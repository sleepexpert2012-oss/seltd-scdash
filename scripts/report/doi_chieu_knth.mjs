/* Sinh biên bản đối chiếu công nợ KNTH (.xlsx) để gửi khách xác nhận.
   Chạy:  node scripts/report/doi_chieu_knth.mjs "<đường dẫn file ra>"
   Số liệu lấy từ src/data/receivable.json (kết xuất từ Supabase), nên chạy
   export_app_data.py trước khi sinh file. Mọi số tiền trong file ĐÃ GỒM VAT. */
import XLSXm from 'xlsx-js-style'
import fs from 'node:fs'
import path from 'node:path'
const XLSX = XLSXm.utils ? XLSXm : XLSXm.default
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const R = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/receivable.json'), 'utf8'))
const KH = R.customers.find(c => c.code === 'KNTH')
const VAT = KH?.vat_rate ?? 0.08
const cv = n => Math.round(n * (1 + VAT))

const NC = 7, o = {}, merges = [], rowh = []
let Rw = 0
const NAVY='FF232A6B', LINE='FFD5D9E8'
const bd = { top:{style:'thin',color:{rgb:LINE}}, bottom:{style:'thin',color:{rgb:LINE}},
             left:{style:'thin',color:{rgb:LINE}}, right:{style:'thin',color:{rgb:LINE}} }
const put = (r,c,v,s)=>{o[XLSX.utils.encode_cell({r,c})]={v:v==null?'':v,t:typeof v==='number'?'n':'s',s}}
const row = (v,s)=>{v.forEach((x,c)=>put(Rw,c,x,typeof s==='function'?s(c,x):s));Rw++}
const band = (v,s)=>{for(let c=0;c<NC;c++)put(Rw,c,c===0?v:'',s);merges.push({s:{r:Rw,c:0},e:{r:Rw,c:NC-1}});Rw++}
const money={numFmt:'#,##0',alignment:{horizontal:'right'},border:bd,font:{sz:10}}
const txt={alignment:{vertical:'center',wrapText:true},border:bd,font:{sz:10}}
const head={fill:{fgColor:{rgb:NAVY}},font:{bold:true,color:{rgb:'FFFFFFFF'},sz:9.5},
            alignment:{horizontal:'center',vertical:'center',wrapText:true},border:bd}
const bold={font:{bold:true,sz:10},border:bd}
const boldM={font:{bold:true,sz:10},numFmt:'#,##0',alignment:{horizontal:'right'},border:bd}
const sect={font:{bold:true,sz:11,color:{rgb:NAVY}},fill:{fgColor:{rgb:'FFEFF1F8'}},border:bd}

band('BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ',{font:{bold:true,sz:15,color:{rgb:NAVY}},alignment:{horizontal:'center'}}); rowh.push({hpt:24})
band('Kỳ đối chiếu đến hết 31/10/2026 · Lập ngày 21/11/2026 · Mọi số tiền ĐÃ GỒM VAT 8%',
     {font:{sz:10,italic:true,color:{rgb:'FF6E739B'}},alignment:{horizontal:'center'}}); rowh.push({hpt:16})
Rw++
const hai = (a,b)=>{row([a,b,'','','','',''],(c)=>c===0?bold:txt);merges.push({s:{r:Rw-1,c:1},e:{r:Rw-1,c:NC-1}})}
hai('BÊN A (bên bán)', R.congTy?.ten || 'CÔNG TY TNHH SẢN XUẤT VÀ THƯƠNG MẠI SLEEP EXPERT')
hai('', `MST ${R.congTy?.mst||''} · ${R.congTy?.diaChi||''}`)
hai('BÊN B (bên mua)', KH?.name || 'KNTH')
hai('', `MST ${KH?.mst||''} · ${KH?.addr||''}`)
Rw++

band('A. PHẦN HAI BÊN ĐÃ KHỚP', sect); rowh.push({hpt:20})
row(['Ngày giao','Chứng từ','Nội dung','','Theo SELTD','Theo KNTH','Chênh'],head); rowh.push({hpt:28})
merges.push({s:{r:Rw-1,c:2},e:{r:Rw-1,c:3}})
const A=[['06/08/2026','PXK002','Nệm Fusion 160×200×27 (a Huy) — chốt 5tr/cái · 1 Core tặng a Thành 0đ',5000000,5000000],
         ['22/09/2026','PXK003','Nệm Fusion 160×200×27 (a Sơn) — chốt 5tr/cái',5000000,5000000],
         ['05/10/2026','PXK004','Giao đợt 1 đơn DH003 — 24 cái',124366777,124366778],
         ['07/10/2026','PXK005','Nệm Fusion 180×200×27 (giao Hà Nội) — chốt 5tr/cái',5000000,5000000],
         ['27/10/2026','PXK007','Giao đợt 3 đơn DH003 — 12 cái',86875546,86875546]]
let sa=0,sb=0
for(const [d,p,t,a,b] of A){sa+=a;sb+=b;row([d,p,t,'',a,b,b-a],(c)=>c>=4?money:txt)}
row(['','Cộng phần đã khớp','','',sa,sb,sb-sa],(c)=>c>=4?boldM:bold)
Rw++

band('B. PHẦN CHƯA KHỚP — ĐỀ NGHỊ QUÝ CÔNG TY XÁC NHẬN', sect); rowh.push({hpt:20})
row(['Mục','Nội dung','','SL','Thành tiền','Theo KNTH','Đề nghị xử lý'],head); rowh.push({hpt:28})
merges.push({s:{r:Rw-1,c:1},e:{r:Rw-1,c:2}})
const B=[
 ['B1','Nệm Power X Flow 160 × 200 × 20 cm — SELTD giao ngày 06/08/2026 theo phiếu PXK002, hàng đang ở Tân Mai. Bảng đối chiếu của Quý công ty không có dòng tương ứng.',
   2, cv(8117024), 0, 'Đề nghị KNTH ghi nhận bổ sung vào công nợ'],
 ['B2','Nệm Foam Power X Core 1m6 15F — Quý công ty ghi ngày 30/10/2026 (PNK10.26.000395, ghi chú "TM 8/9 HÀNG MẪU") là hàng đã mua. SELTD xác định đây là hàng KÝ GỬI tại Tân Mai, chưa phát sinh mua bán.',
   1, 0, 3109622, 'Đề nghị KNTH loại khỏi công nợ, chuyển theo dõi hàng ký gửi'],
]
let b1=0,b2=0
for(const [m,t,q,a,k,x] of B){b1+=a;b2+=k
  row([m,t,'',q,a,k,x],(c)=>c===3?{...money,alignment:{horizontal:'center'}}:(c>=4&&c<=5)?money:txt)
  merges.push({s:{r:Rw-1,c:1},e:{r:Rw-1,c:2}}); rowh.push({hpt:46})}
row(['','Cộng phần chưa khớp','','',b1,b2,''],(c)=>c>=4&&c<=5?boldM:bold)
merges.push({s:{r:Rw-1,c:1},e:{r:Rw-1,c:2}})
Rw++

band('C. TỔNG HỢP SỐ DƯ', sect); rowh.push({hpt:20})
row(['Chỉ tiêu','','','','Theo SELTD','Theo KNTH','Chênh'],head); rowh.push({hpt:22})
merges.push({s:{r:Rw-1,c:0},e:{r:Rw-1,c:3}})
const TA=235008710, TB=229351946
for(const [t,a,b] of [['Hàng đã giao trong kỳ',TA,TB],
                      ['Đã thanh toán (BN10.26.000100 ngày 31/10/2026)',20000000,20000000],
                      ['CÔNG NỢ CÒN LẠI',TA-20000000,TB-20000000]]){
  const st=t.startsWith('CÔNG NỢ')
  row([t,'','','',a,b,a-b],(c)=>c>=4?(st?{...boldM,fill:{fgColor:{rgb:'FFEFF1F8'}}}:money)
                                     :(st?{...bold,fill:{fgColor:{rgb:'FFEFF1F8'}}}:txt))
  merges.push({s:{r:Rw-1,c:0},e:{r:Rw-1,c:3}})}
band(`Chênh lệch ${(TA-TB).toLocaleString('vi-VN')}đ = ${cv(8117024).toLocaleString('vi-VN')}đ (mục B1) trừ ${(3109622).toLocaleString('vi-VN')}đ (mục B2).`,
     {font:{bold:true,sz:10,color:{rgb:'FFB42318'}},alignment:{wrapText:true,vertical:'center'},border:bd}); rowh.push({hpt:24})
Rw+=2
row(['ĐẠI DIỆN BÊN A','','','','ĐẠI DIỆN BÊN B','',''],()=>({font:{bold:true,sz:10},alignment:{horizontal:'center'}}))
merges.push({s:{r:Rw-1,c:0},e:{r:Rw-1,c:2}},{s:{r:Rw-1,c:4},e:{r:Rw-1,c:6}})
row(['(Ký, ghi rõ họ tên, đóng dấu)','','','','(Ký, ghi rõ họ tên, đóng dấu)','',''],
    ()=>({font:{sz:9,italic:true},alignment:{horizontal:'center'}}))
merges.push({s:{r:Rw-1,c:0},e:{r:Rw-1,c:2}},{s:{r:Rw-1,c:4},e:{r:Rw-1,c:6}})

const ws={...o,'!ref':XLSX.utils.encode_range({s:{r:0,c:0},e:{r:Rw+3,c:NC-1}}),
  '!merges':merges,'!rows':rowh,
  '!cols':[{wch:7},{wch:30},{wch:30},{wch:6},{wch:17},{wch:17},{wch:36}]}
const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'Doi chieu KNTH')
XLSX.writeFile(wb, process.argv[2]); console.log('đã tạo:', process.argv[2])
