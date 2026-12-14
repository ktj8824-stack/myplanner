// 테스트플라이트(TestFlight) 내부 테스트 그룹에 빌드를 넣어요 (애플 사용 열쇠로 · 맥 없이)
// 사용: node scripts/testflight-add.mjs <빌드 번호>   (환경: ASC_KEY_ID · ASC_ISSUER_ID · ASC_KEY_P8)
import crypto from 'node:crypto';
const APP = '6842265271', BUILD = process.argv[2];
const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_P8: p8 } = process.env;
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid, typ: 'JWT' }), body = b64({ iss, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: p8.replace(/\r/g, ''), dsaEncoding: 'ieee-p1363' }).toString('base64url');
const tok = `${head}.${body}.${sig}`;
const api = async (path, opt = {}) => {
  const r = await fetch('https://api.appstoreconnect.apple.com' + path, { ...opt, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } });
  const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { }
  if (!r.ok) console.log('  ✗', r.status, path, (j.errors || []).map(e => e.detail).join(' / '));
  return { ok: r.ok, status: r.status, j };
};
const b = await api(`/v1/builds?filter[app]=${APP}&filter[version]=${BUILD}&include=buildBetaDetail`);
const build = b.j.data && b.j.data[0];
if (!build) { console.log('빌드를 못 찾았어요:', BUILD); process.exit(1); }
const det = (b.j.included || []).find(x => x.type === 'buildBetaDetails');
console.log('빌드', BUILD, '처리 상태:', build.attributes.processingState, '· 암호화 답:', build.attributes.usesNonExemptEncryption, '· 내부 테스트 상태:', det && det.attributes.internalBuildState, '· 외부:', det && det.attributes.externalBuildState);
if (build.attributes.usesNonExemptEncryption == null) {
  const r = await api(`/v1/builds/${build.id}`, { method: 'PATCH', body: JSON.stringify({ data: { type: 'builds', id: build.id, attributes: { usesNonExemptEncryption: false } } }) });
  console.log('수출 규정(암호화 안 씀) 답하기:', r.ok ? '완료' : '실패');
}
const g = await api(`/v1/betaGroups?filter[app]=${APP}&limit=50`);
const groups = (g.j.data || []);
console.log('테스트 그룹:', groups.map(x => `${x.attributes.name}(${x.attributes.isInternalGroup ? '내부' : '외부'}${x.attributes.hasAccessToAllBuilds ? '·모든 빌드 자동' : ''})`).join(', ') || '없음');
for (const grp of groups.filter(x => x.attributes.isInternalGroup)) {
  if (grp.attributes.hasAccessToAllBuilds) { console.log(`- ${grp.attributes.name}: 모든 빌드가 자동으로 들어가요`); continue; }
  const r = await api(`/v1/betaGroups/${grp.id}/relationships/builds`, { method: 'POST', body: JSON.stringify({ data: [{ type: 'builds', id: build.id }] }) });
  console.log(`- ${grp.attributes.name}에 넣기:`, r.ok ? '완료' : '실패');
}
if (!groups.some(x => x.attributes.isInternalGroup)) {
  const users = await api(`/v1/users?limit=20`);
  const ids = (users.j.data || []).map(u => ({ type: 'users', id: u.id }));
  const c = await api('/v1/betaGroups', { method: 'POST', body: JSON.stringify({ data: { type: 'betaGroups', attributes: { name: '내부 테스트', isInternalGroup: true, hasAccessToAllBuilds: true }, relationships: { app: { data: { type: 'apps', id: APP } } } } }) });
  console.log('내부 테스트 그룹 만들기:', c.ok ? '완료(모든 빌드 자동)' : '실패');
  if (c.ok && ids.length) { const a = await api(`/v1/betaGroups/${c.j.data.id}/relationships/betaTesters`, { method: 'POST', body: JSON.stringify({ data: [] }) }); void a; }
}
const after = await api(`/v1/builds/${build.id}/buildBetaDetail`);
console.log('지금 내부 테스트 상태:', after.j.data && after.j.data.attributes.internalBuildState);
