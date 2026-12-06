import { useEffect, useMemo, useState } from 'react'
import master from '../data/master'
import { SKU_MAP } from './metrics'

/* Các ô nhập dùng chung cho màn Bán hàng, Phiếu xuất kho và Danh mục. */

export const vnd = n => (n ? new Intl.NumberFormat('vi-VN').format(Math.round(n)) : '')
export const parseVnd = s => {
  const n = Number(String(s ?? '').replace(/[^\d-]/g, ''))
  return Number.isFinite(n) ? n : 0
}
export const today = () => new Date().toISOString().slice(0, 10)

/* Ô tiền có dấu chấm ngăn nghìn. Khi đang gõ thì giữ nguyên chữ người dùng gõ,
   chỉ định dạng lại lúc rời ô — nếu định dạng ngay từng phím thì con trỏ nhảy. */
export function Money({ value, onChange, ph = '0' }) {
  const [t, setT] = useState(vnd(value))
  const [f, setF] = useState(false)
  useEffect(() => { if (!f) setT(vnd(value)) }, [value, f])
  return (
    <input className="sl-in num" value={t} placeholder={ph} inputMode="numeric"
      onFocus={() => setF(true)} onBlur={() => { setF(false); setT(vnd(value)) }}
      onChange={e => { setT(e.target.value); onChange(parseVnd(e.target.value)) }} />
  )
}

/* Bộ chọn SKU có tìm kiếm — 143 SKU mà dùng <select> thì không tìm nổi.

   LỖI ĐÃ SỬA 2026-12-06: trước đây chỉ nhận SKU khi người dùng BẤM CHUỘT vào
   dòng gợi ý. Gõ đúng mã rồi nhấn Tab sang ô kế tiếp thì chữ vừa gõ bị xoá
   sạch, ô trở lại rỗng, nút "Lưu phiếu" khoá cứng mà không báo gì — người dùng
   tưởng nút hỏng. Nay:
     · gõ trúng một SKU duy nhất rồi rời ô -> tự nhận
     · đi bằng phím ↑ ↓, chọn bằng Enter, thoát bằng Esc
     · gõ mà không khớp SKU nào -> GIỮ NGUYÊN chữ đã gõ và tô đỏ, không xoá âm thầm */
export function SkuPick({ value, onChange }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [thua, setThua] = useState('')      // chữ đã gõ nhưng chưa khớp SKU nào
  const s = SKU_MAP[value]
  const hit = useMemo(() => {
    const k = q.trim().toLowerCase()
    if (!k) return master.skus.slice(0, 30)
    return master.skus.filter(x =>
      x.sku.toLowerCase().includes(k) || (x.name || '').toLowerCase().includes(k)).slice(0, 30)
  }, [q])

  const chon = x => { onChange(x.sku); setThua(''); setQ(''); setOpen(false) }

  /* Rời ô: cố đoán ý người dùng thay vì vứt chữ họ vừa gõ.
     Chỉ tự nhận khi KHÔNG THỂ nhầm — trúng y hệt mã, hoặc cả danh sách lọc
     chỉ còn đúng một dòng. Mơ hồ thì để nguyên cho người dùng tự chọn. */
  const roiO = () => {
    setOpen(false)
    const k = q.trim().toLowerCase()
    if (!k) return
    const ynhu = master.skus.find(x => x.sku.toLowerCase() === k)
    const duyNhat = hit.length === 1 ? hit[0] : null
    const x = ynhu || duyNhat
    if (x) { onChange(x.sku); setThua(''); setQ('') } else setThua(q)
  }

  const phim = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi(h => Math.min(h + 1, hit.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter' && open && hit[hi]) { e.preventDefault(); chon(hit[hi]) }
    else if (e.key === 'Escape') { setOpen(false) }
  }

  /* thua = chữ người dùng gõ mà không ra SKU nào. Luôn phải nói ra, kể cả khi
     dòng đã có sẵn SKU cũ — nếu lặng lẽ quay về SKU cũ thì người dùng tưởng
     mình đã đổi thành công. Dòng chưa có SKU thì tô đỏ ô luôn vì sẽ không lưu được. */
  return (
    <div className="sl-sku">
      <input className={`sl-in${thua && !value ? ' sl-chua-chon' : ''}`}
        value={open ? q : (value ? `${value} — ${s?.name || ''}` : thua)}
        placeholder="Gõ mã hoặc tên sản phẩm…"
        title={thua ? `“${thua}” không khớp SKU nào` : (s?.name || '')}
        onFocus={() => { setOpen(true); setQ(value ? '' : thua); setHi(0) }}
        onBlur={() => setTimeout(roiO, 160)}
        onKeyDown={phim}
        onChange={e => { setQ(e.target.value); setHi(0) }} />
      {thua && !open && (
        <i className={`sl-canh-bao${value ? ' giu' : ''}`}>
          “{thua.length > 18 ? thua.slice(0, 18) + '…' : thua}” không khớp SKU nào —
          {value ? ` vẫn giữ ${value}` : ' chọn trong danh sách'}
        </i>
      )}
      {open && (
        <div className="sl-drop">
          {hit.map((x, k) => (
            <button key={x.sku} type="button" className={k === hi ? 'on' : ''}
              ref={k === hi ? el => el?.scrollIntoView({ block: 'nearest' }) : null}
              onMouseEnter={() => setHi(k)}
              onMouseDown={() => chon(x)}>
              <b>{x.sku}</b><span>{x.name}</span>
            </button>
          ))}
          {!hit.length && <div className="sl-empty">Không có SKU nào khớp “{q}”.</div>}
        </div>
      )}
    </div>
  )
}

/* Tên gọn để nhét vừa một cột bảng: ưu tiên thương hiệu trong ngoặc
   ("CÔNG TY ... (KHO NỆM TỔNG HỢP)" -> "KHO NỆM TỔNG HỢP"), nếu không có
   thì bỏ phần loại hình doanh nghiệp ở đầu. Tên đầy đủ vẫn ở tooltip. */
export function tenNgan(ten, ma = '') {
  if (!ten) return ma
  const m = ten.match(/[("“]([^)"”]{3,40})[)"”]/)
  if (m) return m[1].trim()
  return ten.replace(/^(CÔNG TY|CTY)\s+(TNHH|CỔ PHẦN|CP)?\s*/i, '').trim().slice(0, 30)
}
