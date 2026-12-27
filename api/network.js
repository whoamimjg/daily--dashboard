const authenticate=require('../lib/auth')
const {network}=require('../lib/network')
module.exports=async(req,res)=>{
  if(!authenticate(req,res))return
  if(req.method!=='GET')return res.status(405).end()
  const primary=process.env.UNIFI_API_KEY?.trim()
  const work=process.env.UNIFI_API_KEY_WORK?.trim()
  const keys=[]
  if(primary)keys.push([work?'Home':'UniFi',primary])
  if(work&&work!==primary)keys.push(['Work',work])
  if(!keys.length)return res.json({error:'Connect UniFi by adding UNIFI_API_KEY in Vercel Production, then redeploy.'})
  try{res.json(await network(keys))}
  catch{res.status(502).json({error:'UniFi unavailable. Retry refresh.'})}
}
