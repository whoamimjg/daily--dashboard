const authenticate=require('../lib/auth')
const {calendarConfig,readCalendar,CalendarError}=require('../lib/calendar')
module.exports=async(req,res)=>{
  if(!authenticate(req,res))return
  if(req.method!=='GET')return res.status(405).end()
  const {account,start,end,zone}=req.query
  const duration=Date.parse(end)-Date.parse(start)
  if(!['Work','Personal'].includes(account)||!(duration>0&&duration<=8*86400000)||typeof zone!=='string')
    return res.status(400).end()
  try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch{return res.status(400).end()}
  const c=calendarConfig(account)
  if(!c.client_id||!c.client_secret||!c.refresh_token)return res.json({error:'Sign in to Calendar'})
  try{res.json(await readCalendar(c,new Date(start).toISOString(),new Date(end).toISOString(),zone))}
  catch(e){res.status(502).json({error:e instanceof CalendarError?e.message:'Calendar unavailable. Retry refresh.'})}
}
