const authenticate = require('../lib/auth')
const {MailError,config,readMail} = require('../lib/mail')
module.exports = async (req,res)=>{
  if(!authenticate(req,res)) return
  const {account} = req.query
  if(!['Work','Personal'].includes(account)) return res.status(400).end()
  let trashId
  if(req.method==='POST'){
    if(req.headers.origin!=='https://'+req.headers.host || req.headers['x-mail-action']!=='trash' ||
       req.headers['content-type']!=='application/json') return res.status(403).end()
    trashId=req.body?.id
    if(typeof trashId!=='string'||!trashId||trashId.length>2048) return res.status(400).end()
  } else if(req.method!=='GET') return res.status(405).end()
  const c = config(account)
  if(!c.client_id || !c.client_secret) return res.json({error:'Setup required'})
  if(!c.refresh_token) return res.json({error:'Sign in required'})
  try {res.json(await readMail(c,trashId))}
  catch (err) {
    const error = err instanceof MailError ? err.message :
      err.name==='TimeoutError' ? 'Mailbox timed out. Retry refresh.' : 'Unavailable · Retry or reconnect'
    if(err instanceof MailError&&err.retryAfter){
      res.setHeader('Retry-After',String(err.retryAfter))
      return res.status(429).json({error,retryAfter:err.retryAfter})
    }
    if (err instanceof MailError && err.gmailSetup)
      return res.status(502).json({error,gmailSetup:true,project:err.project})
    res.status(502).json({error})
  }
}
