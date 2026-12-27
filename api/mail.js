const authenticate = require('../lib/auth')
const {MailError,config,readMail} = require('../lib/mail')
module.exports = async (req,res)=>{
  if(!authenticate(req,res)) return
  const {account} = req.query
  if(!['Work','Personal'].includes(account)) return res.status(400).end()
  const c = config(account)
  if(!c.client_id || !c.client_secret) return res.json({error:'Setup required'})
  if(!c.refresh_token) return res.json({error:'Sign in required'})
  try {res.json(await readMail(c))}
  catch (err) {
    const error = err instanceof MailError ? err.message :
      err.name==='TimeoutError' ? 'Mailbox timed out. Retry refresh.' : 'Unavailable · Retry or reconnect'
    res.status(502).json({error})
  }
}
