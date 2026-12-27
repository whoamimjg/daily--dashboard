const authenticate=require('../lib/auth')
const {taskClient,readTasks,TaskError,validId}=require('../lib/tasks')
module.exports=async(req,res)=>{
  if(!authenticate(req,res))return
  const {zone}=req.query
  if(typeof zone!=='string')return res.status(400).end()
  try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch{return res.status(400).end()}
  const complete=req.method==='POST'
  if(complete){
    if(req.headers.origin!=='https://'+req.headers.host || req.headers['x-task-action']!=='complete' ||
       req.headers['content-type']!=='application/json')return res.status(403).end()
    if(!validId(req.body?.id)||!validId(req.body?.projectId))return res.status(400).end()
  }else if(req.method!=='GET')return res.status(405).end()
  const token=process.env.TICKTICK_TOKEN?.trim()
  if(!token)return res.json({error:'Connect TickTick to see your tasks.',connect:true})
  const client=taskClient(token)
  try{
    const result=await readTasks(client,zone)
    if(!complete)return res.json(result)
    const {id,projectId}=req.body
    if(!result.tasks.some(t=>t.id===id&&t.projectId===projectId))
      return res.status(409).json({error:'Task no longer listed. Refresh to check.'})
    await client('/project/'+projectId+'/task/'+id+'/complete',{})
    res.json({completed:true})
  }catch(e){
    res.status(502).json({error:e instanceof TaskError?e.message:complete?'Completion unconfirmed. Refresh to check.':'TickTick unavailable. Retry refresh.',connect:e instanceof TaskError&&e.message.includes('Reconnect')})
  }
}
