"use strict";   // 엄격 모드: 선언 안 한 변수 사용 등을 오류로 잡아줌

var canvas;     // HTML의 <canvas> 요소
var gl;         // WebGL 컨텍스트 (모든 gl.xxx 호출의 대상)

// 사면체를 몇 번 쪼갤지. 한 번 쪼갤 때마다 삼각형 수 4배
// 3이면 4면 × 4^3 = 256개 삼각형
var numTimesToSubdivide = 3;

var index = 0;  // 지금까지 만든 정점 개수 (render에서 그릴 개수로 사용)

// GPU로 보낼 배열. 같은 인덱스끼리 짝 (pointsArray[i]의 법선 = normalsArray[i])
var pointsArray = [];
var normalsArray = [];


// ---------- 투영/카메라 관련 ----------
var near = -10;     // ortho 투영의 앞쪽 클리핑 거리
var far = 10;       // ortho 투영의 뒤쪽 클리핑 거리
var radius = 1.5;   // 카메라와 원점 사이 거리
var theta  = 0.0;   // 카메라 구면좌표 각도 1
var phi    = 0.0;   // 카메라 구면좌표 각도 2
var dr = 5.0 * Math.PI/180.0;   // 버튼 한 번에 바뀌는 각도 (5도를 라디안으로)

// ortho 투영의 보이는 범위 (x: -3~3, y: -3~3)
var left = -3.0;
var right = 3.0;
var ytop =3.0;
var bottom = -3.0;

// ---------- 단위 구에 내접하는 정사면체의 꼭짓점 4개 ----------
// 모두 원점에서 거리 1. w=1은 '위치(점)'라는 뜻
var va = vec4(0.0, 0.0, -1.0,1);
var vb = vec4(0.0, 0.942809, 0.333333, 1);
var vc = vec4(-0.816497, -0.471405, 0.333333, 1);
var vd = vec4(0.816497, -0.471405, 0.333333,1);

// ---------- 광원 ----------
// w=0 → (1,1,1) 방향에서 오는 방향광(태양처럼 먼 빛)을 의도
// (단, 셰이더 버그 때문에 실제로는 점광원처럼 처리됨 - html 주석 참고)
var lightPosition = vec4(1.0, 1.0, 1.0, 0.0 );
var lightAmbient = vec4(0.2, 0.2, 0.2, 1.0 );   // 광원의 주변광 색 (약한 회색)
var lightDiffuse = vec4( 1.0, 1.0, 1.0, 1.0 );  // 광원의 확산광 색 (흰색)
var lightSpecular = vec4( 1.0, 1.0, 1.0, 1.0 ); // 광원의 반사광 색 (흰색)

// ---------- 재질 ----------
var materialAmbient = vec4( 1.0, 0.0, 1.0, 1.0 );   // 주변광 반사 계수 (자홍)
var materialDiffuse = vec4( 1.0, 0.8, 0.0, 1.0 );   // 확산 반사 계수 (주황) → 구의 기본 색
var materialSpecular = vec4( 1.0, 1.0, 1.0, 1.0 );  // 정반사 계수 (흰 하이라이트)
var materialShininess = 20.0;                       // 반짝임 계수

var ctm;                                        // 사용 안 함
var ambientColor, diffuseColor, specularColor;  // 사용 안 함

var modelViewMatrix, projectionMatrix;          // 매 프레임 계산할 행렬
var modelViewMatrixLoc, projectionMatrixLoc;    // 셰이더 uniform 위치
var normalMatrix, normalMatrixLoc;              // 법선 변환 행렬과 그 uniform 위치

var eye;                        // 카메라 위치 (render에서 계산)
var at = vec3(0.0, 0.0, 0.0);   // 카메라가 바라보는 점 (원점)
var up = vec3(0.0, 1.0, 0.0);   // 카메라의 위쪽 방향 (y축)


// =====================================================================
// triangle(a,b,c): 삼각형 하나의 정점 3개와 법선 3개를 배열에 추가
// =====================================================================
function triangle(a, b, c) {

     // 삼각형의 두 변 벡터
     var t1 = subtract(b, a);
     var t2 = subtract(c, a);

     // 두 변의 외적 = 면에 수직인 벡터 = 면 법선
     // (외적 순서에 따라 방향이 바깥/안쪽으로 정해짐)
     var normal = normalize(cross(t2, t1));
     normal = vec4(normal);
     normal[3]  = 0.0;      // w=0: 방향 벡터이므로 이동 변환의 영향을 받지 않게 함

     // 꼭짓점 3개에 '같은' 면 법선을 넣음
     // → 삼각형 안에서 보간해도 법선이 같으므로 각 면이 평평하게(각지게) 보임
     // ※ 지형에서는 정점마다 주변 면 법선을 평균한 '정점 법선'으로 바꿔야 부드러워짐
     normalsArray.push(normal);
     normalsArray.push(normal);
     normalsArray.push(normal);


     // 꼭짓점 3개 추가
     pointsArray.push(a);
     pointsArray.push(b);
     pointsArray.push(c);

     index += 3;    // 정점 개수 증가
}


// =====================================================================
// divideTriangle: 삼각형을 재귀적으로 4개씩 쪼개면서 구 표면으로 밀어냄
// =====================================================================
function divideTriangle(a, b, c, count) {
    if ( count > 0 ) {

        // 각 변의 중점
        var ab = mix( a, b, 0.5);
        var ac = mix( a, c, 0.5);
        var bc = mix( b, c, 0.5);

        // 중점은 구 안쪽에 있으므로 원점 기준 길이 1로 늘려 구 표면으로 밀어냄
        // true: 마지막 성분(w)은 빼고 x,y,z만 정규화
        ab = normalize(ab, true);
        ac = normalize(ac, true);
        bc = normalize(bc, true);

        // 삼각형 1개 → 4개 (모서리 3개 + 가운데 1개), 각각 다시 쪼갬
        divideTriangle( a, ab, ac, count - 1 );
        divideTriangle( ab, b, bc, count - 1 );
        divideTriangle( bc, c, ac, count - 1 );
        divideTriangle( ab, bc, ac, count - 1 );
    }
    else {
        // 더 쪼갤 필요 없으면 실제 삼각형으로 추가
        triangle( a, b, c );
    }
}


// =====================================================================
// tetrahedron: 사면체의 4개 면을 각각 n번 쪼갬 → 구 근사
// 인자 순서(a,b,c / d,c,b ...)는 모든 면의 법선이 바깥을 향하도록 감은 방향을 맞춘 것
// ※ 지구 과제에서는 이 방식 대신 위도/경도 이중 for문으로 정점 생성 추천
// =====================================================================
function tetrahedron(a, b, c, d, n) {
    divideTriangle(a, b, c, n);
    divideTriangle(d, c, b, n);
    divideTriangle(a, d, b, n);
    divideTriangle(a, c, d, n);
}


// =====================================================================
// init: 페이지 로드 시 한 번 실행되는 초기화
// =====================================================================
window.onload = function init() {

    // canvas 찾기
    canvas = document.getElementById( "gl-canvas" );

    // WebGL 컨텍스트 생성. 실패하면 경고
    gl = WebGLUtils.setupWebGL( canvas );
    if ( !gl ) { alert( "WebGL isn't available" ); }

    gl.viewport( 0, 0, canvas.width, canvas.height );   // canvas 전체를 그리기 영역으로
    gl.clearColor( 1.0, 1.0, 1.0, 1.0 );                // 배경을 흰색으로 지움

    // 깊이 테스트: 뒤쪽 면이 앞쪽 면을 덮지 않게 함 (은면 제거)
    gl.enable(gl.DEPTH_TEST);

    //
    //  Load shaders and initialize attribute buffers
    //
    // html의 두 셰이더를 컴파일·링크해서 program 생성 후 사용
    var program = initShaders( gl, "vertex-shader", "fragment-shader" );
    gl.useProgram( program );


    // 광원색 × 재질 계수 (성분별 곱)를 미리 계산 → 셰이더로 넘김
    var ambientProduct = mult(lightAmbient, materialAmbient);
    var diffuseProduct = mult(lightDiffuse, materialDiffuse);
    var specularProduct = mult(lightSpecular, materialSpecular);


    // 구 생성 → pointsArray, normalsArray가 채워짐
    tetrahedron(va, vb, vc, vd, numTimesToSubdivide);

    // ---------- 법선 버퍼 ----------
    var nBuffer = gl.createBuffer();                    // GPU 버퍼 생성
    gl.bindBuffer( gl.ARRAY_BUFFER, nBuffer);           // 지금 작업할 버퍼로 지정
    // flatten: JS 배열 → Float32Array 로 바꿔서 GPU에 업로드
    gl.bufferData( gl.ARRAY_BUFFER, flatten(normalsArray), gl.STATIC_DRAW );

    var vNormal = gl.getAttribLocation( program, "vNormal" );      // 셰이더의 vNormal 위치
    gl.vertexAttribPointer( vNormal, 4, gl.FLOAT, false, 0, 0 );   // float 4개씩 끊어 읽기
    gl.enableVertexAttribArray( vNormal);                          // 해당 attribute 활성화


    // ---------- 정점 위치 버퍼 (위와 같은 과정) ----------
    var vBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, flatten(pointsArray), gl.STATIC_DRAW);

    var vPosition = gl.getAttribLocation( program, "vPosition");
    gl.vertexAttribPointer(vPosition, 4, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(vPosition);

    // 매 프레임 바뀌는 행렬 uniform의 위치를 미리 구해둠
    modelViewMatrixLoc = gl.getUniformLocation( program, "modelViewMatrix" );
    projectionMatrixLoc = gl.getUniformLocation( program, "projectionMatrix" );
    normalMatrixLoc = gl.getUniformLocation( program, "normalMatrix" );

    // ---------- 버튼 이벤트 ----------
    // 값만 바꿔두면 다음 render()에서 반영됨
    document.getElementById("Button0").onclick = function(){radius *= 2.0;};
    document.getElementById("Button1").onclick = function(){radius *= 0.5;};
    document.getElementById("Button2").onclick = function(){theta += dr;};
    document.getElementById("Button3").onclick = function(){theta -= dr;};
    document.getElementById("Button4").onclick = function(){phi += dr;};
    document.getElementById("Button5").onclick = function(){phi -= dr;};

    // 분할 횟수 증가: 배열 비우고 init()을 다시 호출해 구를 통째로 재생성
    // ※ init()이 다시 render()를 부르므로 누를 때마다 렌더 루프가 하나씩 늘어남
    //   (동작은 하지만 깔끔한 방식은 아님)
    document.getElementById("Button6").onclick = function(){
        numTimesToSubdivide++;
        index = 0;
        pointsArray = [];
        normalsArray = [];
        init();
    };
    // 분할 횟수 감소 (0 미만으로는 안 내려감)
    document.getElementById("Button7").onclick = function(){
        if(numTimesToSubdivide) numTimesToSubdivide--;
        index = 0;
        pointsArray = [];
        normalsArray = [];
        init();
    };


    // ---------- 변하지 않는 uniform은 한 번만 전송 ----------
    // uniform4fv: vec4 전송, uniform1f: float 하나 전송
    gl.uniform4fv( gl.getUniformLocation(program,
       "ambientProduct"),flatten(ambientProduct) );
    gl.uniform4fv( gl.getUniformLocation(program,
       "diffuseProduct"),flatten(diffuseProduct) );
    gl.uniform4fv( gl.getUniformLocation(program,
       "specularProduct"),flatten(specularProduct) );
    // ※ 조명 변화를 표현하려면 이 전송을 render() 안으로 옮겨 매 프레임 바뀐 위치를 보내면 됨
    gl.uniform4fv( gl.getUniformLocation(program,
       "lightPosition"),flatten(lightPosition) );
    gl.uniform1f( gl.getUniformLocation(program,
       "shininess"),materialShininess );

    render();   // 렌더 루프 시작
}


// =====================================================================
// render: 매 프레임 실행
// =====================================================================
function render() {

    // 색 버퍼 + 깊이 버퍼 둘 다 지움 (깊이를 안 지우면 이전 프레임 값이 남음)
    gl.clear( gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 구면좌표 (radius, theta, phi) → 직교좌표로 카메라 위치 계산
    // → 카메라가 원점 주위를 공전하는 구조
    eye = vec3(radius*Math.sin(theta)*Math.cos(phi),
        radius*Math.sin(theta)*Math.sin(phi), radius*Math.cos(theta));

    // 뷰 행렬. 별도 모델 변환이 없으므로 이게 곧 modelView
    // ※ 자전을 넣으려면: modelViewMatrix = mult(lookAt(eye, at, up), rotateY(angle));
    //   그리고 매 프레임 angle을 증가시키면 됨
    modelViewMatrix = lookAt(eye, at , up);

    // 직교 투영 행렬
    projectionMatrix = ortho(left, right, bottom, ytop, near, far);

    // 법선 행렬: modelView의 왼쪽 위 3x3(회전 부분)만 떼어냄
    // ※ 주의: MV.js 행렬은 행 우선이고 flatten은 .matrix 표시가 있는 행렬만 전치해서 보냄
    //   여기서 만든 건 표시 없는 일반 배열이라 전치 없이 가서 GPU는 역회전 행렬을 받게 됨
    //   물체를 직접 회전시키면 조명이 이상해질 수 있음
    //   안전한 방법: MV.js의 normalMatrix(modelViewMatrix, true) 사용
    //   (함수 이름이 이 전역 변수와 겹치므로 변수 이름을 nMatrix 등으로 바꿔야 함)
    normalMatrix = [
        vec3(modelViewMatrix[0][0], modelViewMatrix[0][1], modelViewMatrix[0][2]),
        vec3(modelViewMatrix[1][0], modelViewMatrix[1][1], modelViewMatrix[1][2]),
        vec3(modelViewMatrix[2][0], modelViewMatrix[2][1], modelViewMatrix[2][2])
    ];


    // 행렬 3개를 셰이더로 전송 (두 번째 인자 false는 WebGL1에서 필수)
    gl.uniformMatrix4fv(modelViewMatrixLoc, false, flatten(modelViewMatrix) );
    gl.uniformMatrix4fv(projectionMatrixLoc, false, flatten(projectionMatrix) );
    gl.uniformMatrix3fv(normalMatrixLoc, false, flatten(normalMatrix) );

    // 삼각형을 3개 정점씩 하나하나 그림
    // ※ gl.drawArrays(gl.TRIANGLES, 0, index); 한 번으로 그려도 결과는 같고 더 빠름
    for( var i=0; i<index; i+=3)
        gl.drawArrays( gl.TRIANGLES, i, 3 );

    // 다음 화면 갱신 때 render를 다시 호출 → 애니메이션 루프
    window.requestAnimFrame(render);
}
