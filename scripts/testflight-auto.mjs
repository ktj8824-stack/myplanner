// 테스트플라이트 '핸드폰' 내부 그룹에 자동 배포(모든 빌드) 켜기 — 로드플래너 · CEO플래너 · 마이플래너만
import crypto from 'node:crypto';
const TARGET = ['로드플래너', 'CEO플래너', '마이플래너'];
const { ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_P8: p8 } = process.env;
const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid, typ: 'JWT' }), body = b64({ iss, iat: now, exp: now + 900, aud: 'appstoreconnect-v1' });
const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: p8.replace(/\r/g, ''), dsaEncoding: 'ieee-p1363' }).toString('base64url');
const tok = `${head}.${body}.${sig}`;
const api = async (p, opt = {}) => { const r = await fetch('https://api.appstoreconnect.apple.com' + p, { ...opt, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } }); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { } return { ok: r.ok, status: r.status, j }; };
const apps = (await api('/v1/apps?limit=50')).j.data;
for (const a of apps.filter(x => TARGET.includes(x.attributes.name))) {
  const groups = (await api(`/v1/betaGroups?filter[app]=${a.id}&limit=50`)).j.data.filter(g => g.attributes.isInternalGroup && g.attributes.name === '핸드폰');
  for (const g of groups) {
    if (g.attributes.hasAccessToAllBuilds) { console.log(`결과:: ${a.attributes.name} 핸드폰 — 이미 켜져 있음`); continue; }
    const r = await api(`/v1/betaGroups/${g.id}`, { method: 'PATCH', body: JSON.stringify({ data: { type: 'betaGroups', id: g.id, attributes: { hasAccessToAllBuilds: true } } }) });
    console.log(`결과:: ${a.attributes.name} 핸드폰 — ${r.ok && r.j.data.attributes.hasAccessToAllBuilds ? '자동 배포 켬' : '실패 ' + r.status + ' ' + JSON.stringify(r.j.errors || '').slice(0, 200)}`);
  }
}
