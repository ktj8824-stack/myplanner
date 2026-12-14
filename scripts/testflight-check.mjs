// 애플 계정의 모든 앱: 테스트플라이트 그룹 자동 배포 여부 · 최신 빌드 상태 확인만 (아무것도 바꾸지 않음)
import crypto from 'node:crypto';
const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_P8: p8 } = process.env;
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid, typ: 'JWT' }), body = b64({ iss, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: p8.replace(/\r/g, ''), dsaEncoding: 'ieee-p1363' }).toString('base64url');
const tok = `${head}.${body}.${sig}`;
const api = async p => { const r = await fetch('https://api.appstoreconnect.apple.com' + p, { headers: { Authorization: 'Bearer ' + tok } }); return r.ok ? r.json() : { data: [], err: r.status }; };
const apps = await api('/v1/apps?limit=50');
for (const a of apps.data) {
  const g = await api(`/v1/betaGroups?filter[app]=${a.id}&limit=50`);
  const b = await api(`/v1/builds?filter[app]=${a.id}&sort=-uploadedDate&limit=1&include=buildBetaDetail,preReleaseVersion`);
  const build = b.data[0], det = (b.included || []).find(x => x.type === 'buildBetaDetails'), pv = (b.included || []).find(x => x.type === 'preReleaseVersions');
  const v = await api(`/v1/apps/${a.id}/appStoreVersions?limit=2`);
  console.log(`앱:: ${a.attributes.name} | 그룹: ${g.data.map(x => `${x.attributes.name}(${x.attributes.isInternalGroup ? '내부' : '외부'}·자동 ${x.attributes.hasAccessToAllBuilds ? '켜짐' : '꺼짐'})`).join(', ') || '없음'} | 최신 빌드: ${build ? `${pv ? pv.attributes.version : ''} (${build.attributes.version}) 내부 ${det && det.attributes.internalBuildState}` : '없음'} | 스토어: ${v.data.map(x => `${x.attributes.versionString} ${x.attributes.appStoreState}`).join(', ')}`);
}
