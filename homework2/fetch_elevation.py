"""
OpenTopoData 공개 API(ETOPO1 데이터셋)에서 위도/경도 격자의 고도를 받아
WebGL에서 바로 읽을 수 있는 elevation.js 파일로 저장하는 스크립트.

사용법 (homework2 폴더에서):
    python fetch_elevation.py

- 외부 라이브러리 없이 파이썬 기본 모듈만 사용
- 공개 API 제한: 요청당 최대 100개 좌표, 초당 1회, 하루 1000회
  2도 간격이면 91 x 180 = 16,380개 좌표 -> 약 164회 요청, 3분 정도 걸림
- ETOPO1은 바다 깊이(음수)까지 포함하는 전 지구 고도 데이터 (약 1.8km 해상도)
"""

import json
import time
import urllib.parse
import urllib.request

STEP = 2                        # 격자 간격(도). Earth.js가 elevation.js의 ELEV_STEP을 읽어 맞춤
API = "https://api.opentopodata.org/v1/etopo1"
BATCH = 100                     # 요청당 최대 좌표 수
OUTPUT = "elevation.js"

# 위도: -90(남극) ~ 90(북극), 경도: -180 ~ 180-STEP (180도는 -180도와 같은 선이라 제외)
lats = [-90 + i * STEP for i in range(180 // STEP + 1)]
lons = [-180 + j * STEP for j in range(360 // STEP)]

# 극점(±90)은 ETOPO1 범위 경계라 아주 조금 안쪽 값으로 요청
def clamp_lat(lat):
    return max(min(lat, 89.99), -89.99)

points = [(clamp_lat(lat), lon) for lat in lats for lon in lons]
elevations = []

def request(batch):
    locations = "|".join(f"{lat},{lon}" for lat, lon in batch)
    url = API + "?locations=" + urllib.parse.quote(locations, safe=",|.-")
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=30) as res:
                data = json.load(res)
            if data.get("status") == "OK":
                return [r["elevation"] for r in data["results"]]
            print("  API 응답 오류:", data.get("error"), "- 재시도")
        except Exception as e:
            print("  요청 실패:", e, "- 재시도")
        time.sleep(2 + attempt * 2)     # 실패하면 점점 길게 쉬었다가 재시도
    raise RuntimeError("5번 재시도했지만 실패했습니다. 잠시 후 다시 실행하세요.")

total = (len(points) + BATCH - 1) // BATCH
print(f"격자 {len(lats)} x {len(lons)} = {len(points)}개 좌표, 요청 {total}회")

for k in range(0, len(points), BATCH):
    elevations.extend(request(points[k:k + BATCH]))
    print(f"  {k // BATCH + 1}/{total} 완료")
    time.sleep(1.1)                     # 초당 1회 제한 준수

# 2차원 배열로 변환: elevData[i][j], i = 위도 인덱스(남->북), j = 경도 인덱스(서->동)
grid = []
for i in range(len(lats)):
    row = elevations[i * len(lons):(i + 1) * len(lons)]
    grid.append([0 if h is None else int(round(h)) for h in row])

with open(OUTPUT, "w", encoding="utf-8") as f:
    f.write("// fetch_elevation.py로 생성한 고도 데이터 (OpenTopoData API, ETOPO1, 단위 m)\n")
    f.write(f"// 위도 -90~90, 경도 -180~{180 - STEP}, {STEP}도 간격\n")
    f.write(f"var ELEV_STEP = {STEP};\n")
    f.write("var elevData = [\n")
    for row in grid:
        f.write("[" + ",".join(map(str, row)) + "],\n")
    f.write("];\n")

print(f"{OUTPUT} 저장 완료")
