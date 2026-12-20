import {writeFileSync,copyFileSync,existsSync} from 'node:fs'
import {deflateSync,crc32} from 'node:zlib'

const font = 'node_modules/@fontsource-variable/manrope/'
if (existsSync(font)) {
  copyFileSync(font+'files/manrope-latin-wght-normal.woff2','web/manrope.woff2')
  if(existsSync(font+'LICENSE')) copyFileSync(font+'LICENSE','web/Manrope-LICENSE.txt')
}
function int32(n){const b=Buffer.alloc(4); b.writeUInt32BE(n); return b}
function chunk(key,data){
  const payload=Buffer.concat([Buffer.from(key),data])
  return Buffer.concat([int32(data.length),payload,int32(crc32(payload))])
}
const points=[[12,20],[22,45],[32,24],[41,45],[52,19]]
function inside(x,y){
  return points.slice(1).some(([a,b],i)=>{
    const [u,v]=points[i],dx=a-u,dy=b-v
    const t=Math.min(1, Math.max(0, ((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy)))
    return (x-u-t*dx)**2+(y-v-t*dy)**2<=9
  })
}
for(const n of [180,192,512]){
  const raw=Buffer.alloc(n*(n*3+1))
  for(let i=0;i<n;i++) for(let j=0;j<n;j++){
    let count=0
    for(const a of [.25,.75]) for(const b of [.25,.75]) count+=Number(inside((j+a)*64/n,(i+b)*64/n))
    const off=i*(n*3+1)+j*3+1
    ;[11,69,62].forEach((c,k)=>raw[off+k]=Math.round(c+([196,245,155][k]-c)*count/4))
  }
  writeFileSync('web/icon-'+n+'.png', Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([int32(n),int32(n),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]))
}
