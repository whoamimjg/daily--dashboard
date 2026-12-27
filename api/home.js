const fs = require('node:fs')
const path = require('node:path')
const template = fs.readFileSync(path.join(process.cwd(), 'lib/dashboard.html'), 'utf8')
const authenticate = require('../lib/auth')
module.exports = function home(req, res) {
  if (!authenticate(req,res)) return
  const nonce = require('node:crypto').randomBytes(18).toString('base64')
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; script-src 'nonce-" + nonce + "'; frame-ancestors 'none'")
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(template.replace('__NONCE__', nonce))
}
