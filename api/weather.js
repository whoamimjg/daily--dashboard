const authenticate=require('../lib/auth')
const {loadWeather}=require('../lib/weather')
module.exports=async(req,res)=>{
  if(!authenticate(req,res))return
  if(req.method!=='GET')return res.status(405).end()
  res.json({cities:await loadWeather()})
}
