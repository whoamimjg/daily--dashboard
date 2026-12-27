const {createHash, timingSafeEqual} = require('node:crypto')
const digest = value => createHash('sha256').update(value).digest()

module.exports = function home(req, res) {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
  const {DASHBOARD_USER:user, DASHBOARD_PASSWORD:password} = process.env
  if (!user || !password) return res.status(503).end('Private dashboard login is pending configuration.')
  const expected = 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest(expected))) {
    res.setHeader('WWW-Authenticate','Basic realm="Daily dashboard", charset="UTF-8"')
    return res.status(401).end('Sign in required.')
  }
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Daybreak · Daily dashboard</title>
<style>
body{margin:0;display:grid;place-items:center;min-height:100svh;background:radial-gradient(ellipse at 68% 18%,#342663,transparent 65%),#10112b;color:#faf8ff;font:17px/1.6 system-ui}
main{width:min(75vw,520px);padding:clamp(24px,5vw,60px);border:1px solid #ffffff21;border-radius:28px;background:#171732aa;box-shadow:0 30px 90px #09071c66}
b{color:#c5abff;letter-spacing:.22em;font-size:12px}h1{font-size:clamp(36px,6vw,58px);letter-spacing:-.05em;line-height:1.1;margin:28px 0 16px}p{color:#c2bfdc;margin:0}
</style><main><b>◒ &nbsp; DAYBREAK</b><h1>Welcome in.</h1><p>Your dashboard is private. No data sources are connected yet.</p></main>`)
}
