const {createHash, timingSafeEqual} = require('node:crypto')
const digest = value => createHash('sha256').update(value).digest()

module.exports = function authenticate(req,res){
  res.setHeader('Cache-Control','private, no-store')
  const {DASHBOARD_USER:user, DASHBOARD_PASSWORD:password} = process.env
  if (!user || !password) return void res.status(503).end('Private dashboard login is pending configuration.')
  const expected = 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest(expected))) {
    res.setHeader('WWW-Authenticate','Basic realm="Daily dashboard", charset="UTF-8"')
    return void res.status(401).end('Sign in required.')
  }
  return true
}
