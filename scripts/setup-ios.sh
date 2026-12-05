#!/bin/bash
# =====================================================================
# 마이플래너 아이폰 앱 준비 (맥 터미널에서 실행)
#   bash ~/Documents/마이플래너_아이폰_준비.sh
# 하는 일: 최신 코드 받기 → 패키지 설치 → 웹 빌드 → 아이폰 프로젝트 만들기/갱신
#          → 알람 음악·안전한 알림창·카카오·위치 설정 → 엑스코드 열기
# 여러 번 실행해도 안전합니다 (두 번째부터는 갱신만 함).
# =====================================================================
set -e
APP_DIR="${APP_DIR:-$HOME/Documents/myplanner-app}"   # GitHub 빌드(CI)에서는 저장소 폴더
BUNDLE_ID="kr.myplanner.app"
TEAM_ID="WKR837G6CH"

step() { echo; echo "▶ $1"; }

step "1/6 최신 코드 받기"
if [ -n "$CI" ]; then
  echo "   GitHub 빌드: 받은 코드 그대로 사용"
elif [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  git clone https://github.com/ktj8824-stack/myplanner.git "$APP_DIR"
fi
cd "$APP_DIR"

step "2/6 패키지 설치 (처음엔 몇 분 걸려요)"
npm install --no-audit --no-fund

step "3/6 웹 화면 빌드 + 알람 음악 넣기"
node build.js
cp native/ios/mp_alarm.caf www/mp_alarm.caf

step "4/6 아이폰 프로젝트 만들기/갱신"
if [ ! -d ios ]; then npx cap add ios; fi
npx cap sync ios

step "5/6 아이폰 설정 (앱 ID·팀·알림창·카카오·위치)"
cp native/ios/AppDelegate.swift ios/App/App/AppDelegate.swift
cp native/ios/SceneDelegate.swift ios/App/App/SceneDelegate.swift
# 앱 아이콘·시작 화면 (마이플래너 해 뜨는 시계)
AS=ios/App/App/Assets.xcassets
cp native/ios/assets/AppIcon-1024.png "$AS/AppIcon.appiconset/AppIcon-512@2x.png"
for f in splash-2732x2732.png splash-2732x2732-1.png splash-2732x2732-2.png; do cp native/ios/assets/splash-2732.png "$AS/Splash.imageset/$f"; done
PB=ios/App/App.xcodeproj/project.pbxproj
sed -i '' "s/PRODUCT_BUNDLE_IDENTIFIER = [^;]*;/PRODUCT_BUNDLE_IDENTIFIER = $BUNDLE_ID;/g" "$PB"
if ! grep -q "DEVELOPMENT_TEAM = $TEAM_ID" "$PB"; then
  sed -i '' "s/\(PRODUCT_BUNDLE_IDENTIFIER = $BUNDLE_ID;\)/\1\\
				DEVELOPMENT_TEAM = $TEAM_ID;/g" "$PB"
fi
PL=ios/App/App/Info.plist
PB_="/usr/libexec/PlistBuddy"
KAKAO_KEY=$(node -e "global.window={};eval(require('fs').readFileSync('js/defaults.js','utf8'));process.stdout.write((window.APP_DEFAULTS||{}).KAKAO_NATIVE_APP_KEY||'')")
$PB_ -c "Set :CFBundleDisplayName 마이플래너" "$PL" 2>/dev/null || $PB_ -c "Add :CFBundleDisplayName string 마이플래너" "$PL"
$PB_ -c "Delete :LSApplicationQueriesSchemes" "$PL" 2>/dev/null || true
$PB_ -c "Add :LSApplicationQueriesSchemes array" "$PL"
for s in kakaokompassauth kakaolink kakaotalk kakaomap tmap kakaot; do $PB_ -c "Add :LSApplicationQueriesSchemes: string $s" "$PL"; done
$PB_ -c "Delete :CFBundleURLTypes" "$PL" 2>/dev/null || true
$PB_ -c "Add :CFBundleURLTypes array" "$PL"
$PB_ -c "Add :CFBundleURLTypes:0 dict" "$PL"
$PB_ -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$PL"
# 차에 타면 자동 길안내 (단축어 'URL 열기' → myplanner://next)
$PB_ -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes: string myplanner" "$PL"
if [ -n "$KAKAO_KEY" ]; then
  $PB_ -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes: string kakao$KAKAO_KEY" "$PL"
fi
$PB_ -c "Delete :NSLocationWhenInUseUsageDescription" "$PL" 2>/dev/null || true
$PB_ -c "Add :NSLocationWhenInUseUsageDescription string 지금 있는 곳을 출발지로 쓰려면 위치가 필요해요." "$PL"
# 마이크: AI 비서 음성 입력 (문구가 없으면 마이크를 쓰는 순간 앱이 꺼짐) — 2026-12-05 스토어 점검
$PB_ -c "Delete :NSMicrophoneUsageDescription" "$PL" 2>/dev/null || true
$PB_ -c "Add :NSMicrophoneUsageDescription string AI 비서에게 말로 일정을 알려 줄 때 마이크를 써요." "$PL"
# 광고(애드몹): 앱 ID · 추적 허용 질문 문구 · 구글 광고 네트워크 (앱 ID가 아직 없으면 구글 시험용 ID)
ADMOB_IOS=$(node -e "global.window={};eval(require('fs').readFileSync('js/defaults.js','utf8'));process.stdout.write((window.APP_DEFAULTS||{}).ADMOB_APP_ID_IOS||'')")
[ -z "$ADMOB_IOS" ] && ADMOB_IOS="ca-app-pub-3940256099942544~1458002511"
$PB_ -c "Delete :GADApplicationIdentifier" "$PL" 2>/dev/null || true
$PB_ -c "Add :GADApplicationIdentifier string $ADMOB_IOS" "$PL"
$PB_ -c "Delete :NSUserTrackingUsageDescription" "$PL" 2>/dev/null || true
$PB_ -c "Add :NSUserTrackingUsageDescription string 허용하면 관심 있을 만한 광고가 나와요. 허용하지 않아도 앱은 그대로 쓸 수 있어요." "$PL"
$PB_ -c "Delete :SKAdNetworkItems" "$PL" 2>/dev/null || true
$PB_ -c "Add :SKAdNetworkItems array" "$PL"
$PB_ -c "Add :SKAdNetworkItems:0 dict" "$PL"
$PB_ -c "Add :SKAdNetworkItems:0:SKAdNetworkIdentifier string cstr6suwn9.skadnetwork" "$PL"
# 암호화: 일반 HTTPS만 씀 → 업로드 때마다 묻는 수출 규정 질문 생략
$PB_ -c "Delete :ITSAppUsesNonExemptEncryption" "$PL" 2>/dev/null || true
$PB_ -c "Add :ITSAppUsesNonExemptEncryption bool false" "$PL"
# Apple 로그인 (Sign in with Apple) 권한
cat > ios/App/App/App.entitlements <<'ENT'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.developer.applesignin</key>
	<array>
		<string>Default</string>
	</array>
</dict>
</plist>
ENT
if ! grep -q "CODE_SIGN_ENTITLEMENTS = App/App.entitlements" "$PB"; then
  sed -i '' "s/\(PRODUCT_BUNDLE_IDENTIFIER = $BUNDLE_ID;\)/\1\\
				CODE_SIGN_ENTITLEMENTS = App\/App.entitlements;/g" "$PB"
fi
# 버전: 보이는 버전 1.0.0, 빌드 번호는 실행한 시각 (앱스토어는 올릴 때마다 더 큰 번호가 필요)
MV="${MP_VERSION:-1.0.0}"
BUILD=$(date +%Y%m%d%H%M)
sed -i '' "s/MARKETING_VERSION = [^;]*;/MARKETING_VERSION = $MV;/g" "$PB"
sed -i '' "s/CURRENT_PROJECT_VERSION = [^;]*;/CURRENT_PROJECT_VERSION = $BUILD;/g" "$PB"
# 아이폰 전용 (아이패드 화면은 따로 안 만듦 → 앱스토어 아이패드 스크린샷이 필요 없게) — 12/03
sed -i '' 's/TARGETED_DEVICE_FAMILY = "1,2";/TARGETED_DEVICE_FAMILY = 1;/g' "$PB"
echo "   버전 $MV (빌드 $BUILD)"

if [ -n "$CI" ]; then echo; echo "✅ 준비 끝 (GitHub 빌드)"; exit 0; fi
step "6/6 엑스코드 열기"
open ios/App/App.xcodeproj
echo
echo "✅ 준비 끝! 엑스코드 위쪽 기기 목록에서 내 아이폰을 고르고 ▶(실행)을 누르세요."
echo "   처음 한 번은 아이폰 [설정 > 일반 > VPN 및 기기 관리]에서 개발자 앱을 신뢰해 주세요."
