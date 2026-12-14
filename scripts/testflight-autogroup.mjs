// 로드·CEO·마이플래너: 자동 배포가 켜진 내부 그룹 '핸드폰 자동'을 새로 만들고 '핸드폰' 그룹 테스터를 그대로 넣음
// (애플은 내부 그룹의 자동 배포를 그룹 만들 때만 정할 수 있어요)
import crypto from 'node:crypto';
const TARGET = ['로드플래너', 'CEO플래너', '마이플래너'], NAME = '핸드폰 자동';
const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_P8: p8 } = process.env;
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid, typ: 'JWT' }), body = b64({ iss, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: p8.replace(/\r/g, ''), dsaEncoding: 'ieee-p1363' }).toString('base64url');
const tok = `${head}.${body}.${sig}`;
const api = async (p, opt = {}) => { const r = await fetch('https://api.appstoreconnect.apple.com' + p, { ...opt, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { } return { ok: r.ok, status: r.status, j, err: (j.errors || []).map(e => e.detail).join(' / ').slice(0, 200) }; };
const apps = (await api('/v1/apps?limit=50')).j.data;
for (const a of apps.filter(x => TARGET.includes(x.attributes.name))) {
  const groups = (await api(`/v1/betaGroups?filter[app]=${a.id}&limit=50`)).j.data;
  const old = groups.find(g => g.attributes.isInternalGroup && g.attributes.name === '핸드폰');
  let grp = groups.find(g => g.attributes.isInternalGroup && g.attributes.hasAccessToAllBuilds);
  if (grp) { console.log(`결과:: ${a.attributes.name} — 자동 배포 그룹 '${grp.attributes.name}' 이미 있음`); }
  else {
    const c = await api('/v1/betaGroups', { method: 'POST', body: JSON.stringify({ data: { type: 'betaGroups', attributes: { name: NAME, isInternalGroup: true, hasAccessToAllBuilds: true }, relationships: { app: { data: { type: 'apps', id: a.id } } } } }) });
    if (!c.ok) { console.log(`결과:: ${a.attributes.name} — 그룹 만들기 실패 ${c.status} ${c.err}`); continue; }
    grp = c.j.data;
    console.log(`결과:: ${a.attributes.name} — '${NAME}' 그룹 만듦 (자동 배포 ${grp.attributes.hasAccessToAllBuilds ? '켜짐' : '꺼짐'})`);
  }
  if (old) {
    const testers = (await api(`/v1/betaGroups/${old.id}/betaTesters?limit=50`)).j.data || [];
    if (testers.length) {
      const r = await api(`/v1/betaGroups/${grp.id}/relationships/betaTesters`, { method: 'POST', body: JSON.stringify({ data: testers.map(t => ({ type: 'betaTesters', id: t.id })) }) });
      console.log(`결과:: ${a.attributes.name} — 테스터 ${testers.length}명 넣기 ${r.ok ? '완료' : '실패 ' + r.status + ' ' + r.err}`);
    } else console.log(`결과:: ${a.attributes.name} — '핸드폰' 그룹에 테스터 없음`);
  }
}
