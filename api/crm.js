const authenticate=require('../lib/auth')
const {irisClient,report,IrisError}=require('../lib/crm')
module.exports=async(req,res)=>{
  if(!authenticate(req,res))return
  if(req.method!=='GET')return res.status(405).end()
  const timeZone=process.env.IRIS_TIME_ZONE||'America/New_York'
  try{
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
    res.json({...await report(irisClient(),today,undefined,undefined,timeZone),timeZone})
  }catch(e){
    res.status(502).json({error:e instanceof IrisError?e.message:'IRIS unavailable. Check your site URL and retry.'})
  }
}
