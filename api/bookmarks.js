const authenticate=require('../lib/auth')
const allowed=['RevitPay','Self Hosted','Super C Websites','Point of Sale Systems','Microsoft','Developer','Banks/Gateways','Main']
const normalize=name=>String(name).trim().toLowerCase()
class LinkError extends Error {}

async function bookmarks(req,res){
  if(!authenticate(req,res))return
  if(req.method!=='GET')return res.status(405).end()
  const token=process.env.LINKWARDEN_TOKEN?.trim()
  let base
  try{base=new URL(process.env.LINKWARDEN_URL?.trim())}catch{}
  if(!token||!base||base.protocol!=='https:'||base.username||base.password)
    return res.json({error:'Set LINKWARDEN_URL (HTTPS) and LINKWARDEN_TOKEN in Vercel, then redeploy.'})
  const root=base.origin+base.pathname.replace(/\/+$/,'').replace(/\/api\/v1$/,'')+'/api/v1/'
  const signal=AbortSignal.timeout(16000)
  async function get(path){
    const response=await fetch(root+path,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',cache:'no-store',signal})
    if([401,403].includes(response.status))throw new LinkError('Check Linkwarden token and collection access.')
    if(!response.ok)throw new LinkError('Linkwarden HTTP '+response.status)
    const data=(await response.json()).response
    if(!Array.isArray(data))throw new LinkError('Unexpected Linkwarden response.')
    return data
  }
  const reason=e=>e instanceof LinkError?e.message:'Linkwarden unavailable.'
  try{
    const collections=await get('collections')
    const groups=await Promise.all(allowed.map(async name=>{
      const matches=collections.filter(c=>normalize(c.name)===normalize(name))
      const group={name,links:[]}
      if(matches.length!==1)return {...group,error:matches.length?'Duplicate collection name':'Collection not found'}
      const id=String(matches[0].id)
      if(!/^\d+$/.test(id))return {...group,error:'Invalid collection ID'}
      const seen=new Set()
      const query=new URLSearchParams({sort:'0',collectionId:id})
      try{
        for(let page=0;page<50;page++){
          const items=await get('links?'+query)
          if(!items.length)return group
          const before=seen.size
          for(const item of items){
            if(String(item.collectionId??item.collection?.id)!==id){
              group.error='Some links could not be verified'
              continue
            }
            if(seen.has(item.id))continue
            seen.add(item.id)
            if(!item.url)continue
            let url
            try{url=new URL(item.url)}catch{continue}
            if(!['https:','http:'].includes(url.protocol)||url.username||url.password)continue
            group.links.push({title:String(item.name||url.hostname),url:url.href})
          }
          const last=items.at(-1).id
          if(seen.size===before||!/^\d+$/.test(String(last)))break
          query.set('cursor',String(last))
        }
        group.error='Link list may be incomplete'
      }catch(e){group.error=reason(e)}
      return group
    }))
    res.json({groups})
  }catch(e){res.status(502).json({error:reason(e)})}
}
module.exports=bookmarks
