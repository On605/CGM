"use strict";

var canvas;
var gl;
var program;

var index = 0;
var pointsArray = [];     // 정점 변위용 (고도 반영)
var spherePoints = [];    // 범프 매핑용 (반지름 1.0 구)
var normalsArray = [];
var colorsArray = [];

var dispBuffer, bumpBuffer;
var vPosition;

// elevation.js 격자 크기 (2도 간격)
var step = 2;
var rows = 91;   // 위도: -90 ~ 90
var cols = 180;  // 경도: -180 ~ 178

var heightScale = 0.1;
var maxElev = 8848.0;

// 자전, 조명, 카메라 변수
var spinAngle = 0.0;
var spinSpeed = 0.4;
var isSpinning = true;
var lightAngle = 60.0;

var radius = 4.6;
var theta = radians(20.0);
var phi = 0.0;

var eye;
var at = vec3(0.0, 0.0, 0.0);
var up = vec3(0.0, 1.0, 0.0);

// 조명 및 재질
var lightAmbient = vec4(0.1, 0.1, 0.15, 1.0);
var lightDiffuse = vec4(1.0, 1.0, 1.0, 1.0);
var lightSpecular = vec4(0.3, 0.3, 0.3, 1.0);

var materialAmbient = vec4(1.0, 1.0, 1.0, 1.0);
var materialDiffuse = vec4(1.0, 1.0, 1.0, 1.0);
var materialSpecular = vec4(1.0, 1.0, 1.0, 1.0);
var materialShininess = 30.0;

var modelViewMatrix, projectionMatrix, nMatrix;
var modelViewMatrixLoc, projectionMatrixLoc, normalMatrixLoc, lightPositionLoc;


// 위경도 인덱스로 3D 좌표 계산 (flat이 true면 반지름 1.0 고정)
function getVertex(i, j, flat) {
    var lat = -90.0 + i * step;
    var lon = -180.0 + j * step;
    var latRad = radians(lat);
    var lonRad = radians(lon);

    var h = elevData[i][j] || 0;
    var r = 1.0;
    if (!flat && h > 0) {
        r += heightScale * (h / maxElev);
    }

    var x = r * Math.cos(latRad) * Math.sin(lonRad);
    var y = r * Math.sin(latRad);
    var z = r * Math.cos(latRad) * Math.cos(lonRad);

    return vec4(x, y, z, 1.0);
}


// 고도별 색상 지정
function getColor(i, j) {
    var lat = -90.0 + i * step;
    var h = elevData[i][j] || 0;

    if (h <= 0) {
        if (h < -3000) return vec3(0.0, 0.1, 0.4);   // 깊은 바다
        return vec3(0.1, 0.4, 0.8);                  // 얕은 바다
    }
    if (Math.abs(lat) > 66.0) {
        return vec3(0.95, 0.95, 1.0);                // 극지방 빙하
    }
    if (h < 500) {
        return vec3(0.2, 0.6, 0.2);                  // 평지
    } else if (h < 2500) {
        return vec3(0.5, 0.4, 0.2);                  // 산지
    } else {
        return vec3(0.9, 0.9, 0.9);                  // 고산 지대
    }
}


// 인접 격자점과의 벡터 외적으로 정점 법선 계산
function getNormal(i, j) {
    if (i === 0) return vec4(0.0, -1.0, 0.0, 0.0);
    if (i === rows - 1) return vec4(0.0, 1.0, 0.0, 0.0);

    var prevJ = (j - 1 + cols) % cols;
    var nextJ = (j + 1) % cols;

    var dLon = subtract(getVertex(i, nextJ, false), getVertex(i, prevJ, false));
    var dLat = subtract(getVertex(i + 1, j, false), getVertex(i - 1, j, false));

    var n = normalize(cross(dLon, dLat));
    return vec4(n[0], n[1], n[2], 0.0);
}


// 격자 한 칸(사각형)을 삼각형 두 개로 분할해 추가
function quad(i, j) {
    var nextJ = (j + 1) % cols;

    var v = [
        getVertex(i, j, false),
        getVertex(i + 1, j, false),
        getVertex(i + 1, nextJ, false),
        getVertex(i, nextJ, false)
    ];
    var sv = [
        getVertex(i, j, true),
        getVertex(i + 1, j, true),
        getVertex(i + 1, nextJ, true),
        getVertex(i, nextJ, true)
    ];
    var n = [
        getNormal(i, j),
        getNormal(i + 1, j),
        getNormal(i + 1, nextJ),
        getNormal(i, nextJ)
    ];
    var c = [
        getColor(i, j),
        getColor(i + 1, j),
        getColor(i + 1, nextJ),
        getColor(i, nextJ)
    ];

    var indices = [0, 1, 2, 0, 2, 3];
    for (var k = 0; k < indices.length; k++) {
        var idx = indices[k];
        pointsArray.push(v[idx]);
        spherePoints.push(sv[idx]);
        normalsArray.push(n[idx]);
        colorsArray.push(c[idx]);
        index++;
    }
}


function buildEarth() {
    for (var i = 0; i < rows - 1; i++) {
        for (var j = 0; j < cols; j++) {
            quad(i, j);
        }
    }
}


window.onload = function init() {
    canvas = document.getElementById("gl-canvas");

    gl = WebGLUtils.setupWebGL(canvas);
    if (!gl) { alert("WebGL isn't available"); }

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(1.0, 1.0, 1.0, 1.0);
    gl.enable(gl.DEPTH_TEST);

    program = initShaders(gl, "vertex-shader", "fragment-shader");
    gl.useProgram(program);

    buildEarth();

    // 법선 버퍼
    var nBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(normalsArray), gl.STATIC_DRAW);
    var vNormal = gl.getAttribLocation(program, "vNormal");
    gl.vertexAttribPointer(vNormal, 4, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(vNormal);

    // 색상 버퍼
    var cBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(colorsArray), gl.STATIC_DRAW);
    var vColor = gl.getAttribLocation(program, "vColor");
    gl.vertexAttribPointer(vColor, 3, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(vColor);

    // 정점 위치 버퍼 2개 (정점 변위용 / 범프 매핑용)
    dispBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, dispBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(pointsArray), gl.STATIC_DRAW);

    bumpBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bumpBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(spherePoints), gl.STATIC_DRAW);

    vPosition = gl.getAttribLocation(program, "vPosition");
    gl.enableVertexAttribArray(vPosition);

    modelViewMatrixLoc = gl.getUniformLocation(program, "modelViewMatrix");
    projectionMatrixLoc = gl.getUniformLocation(program, "projectionMatrix");
    normalMatrixLoc = gl.getUniformLocation(program, "normalMatrix");
    lightPositionLoc = gl.getUniformLocation(program, "lightPosition");

    var ambientProduct = mult(lightAmbient, materialAmbient);
    var diffuseProduct = mult(lightDiffuse, materialDiffuse);
    var specularProduct = mult(lightSpecular, materialSpecular);

    gl.uniform4fv(gl.getUniformLocation(program, "ambientProduct"), flatten(ambientProduct));
    gl.uniform4fv(gl.getUniformLocation(program, "diffuseProduct"), flatten(diffuseProduct));
    gl.uniform4fv(gl.getUniformLocation(program, "specularProduct"), flatten(specularProduct));
    gl.uniform1f(gl.getUniformLocation(program, "shininess"), materialShininess);

    // UI 이벤트
    document.getElementById("speedSlider").oninput = function (e) {
        spinSpeed = e.target.value / 50.0;
    };
    document.getElementById("toggleSpin").onclick = function () {
        isSpinning = !isSpinning;
    };
    document.getElementById("lightSlider").oninput = function (e) {
        lightAngle = Number(e.target.value);
    };
    document.getElementById("thetaSlider").oninput = function (e) {
        theta = radians(Number(e.target.value));
    };
    document.getElementById("phiSlider").oninput = function (e) {
        phi = radians(Number(e.target.value));
    };

    render();
};


function render() {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (isSpinning) {
        spinAngle = (spinAngle + spinSpeed) % 360.0;
    }

    eye = vec3(
        radius * Math.cos(theta) * Math.sin(phi),
        radius * Math.sin(theta),
        radius * Math.cos(theta) * Math.cos(phi)
    );

    var viewMatrix = lookAt(eye, at, up);
    var modelMatrix = mult(rotateZ(23.4), rotateY(spinAngle));
    modelViewMatrix = mult(viewMatrix, modelMatrix);

    // 반쪽 캔버스 비율(400 / 450)에 맞춘 투영 및 법선 행렬
    var halfWidth = canvas.width / 2;
    projectionMatrix = perspective(45.0, halfWidth / canvas.height, 0.1, 20.0);
    nMatrix = normalMatrix(modelViewMatrix, true);

    var rad = radians(lightAngle);
    var lightPos = mult(viewMatrix, vec4(Math.sin(rad), 0.0, Math.cos(rad), 0.0));

    gl.uniformMatrix4fv(modelViewMatrixLoc, false, flatten(modelViewMatrix));
    gl.uniformMatrix4fv(projectionMatrixLoc, false, flatten(projectionMatrix));
    gl.uniformMatrix3fv(normalMatrixLoc, false, flatten(nMatrix));
    gl.uniform4fv(lightPositionLoc, flatten(lightPos));

    // 1. 왼쪽 절반 화면: 범프 매핑 지구
    gl.viewport(0, 0, halfWidth, canvas.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, bumpBuffer);
    gl.vertexAttribPointer(vPosition, 4, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, index);

    // 2. 오른쪽 절반 화면: 정점 변위 지구
    gl.viewport(halfWidth, 0, halfWidth, canvas.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, dispBuffer);
    gl.vertexAttribPointer(vPosition, 4, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, index);

    window.requestAnimFrame(render);
}