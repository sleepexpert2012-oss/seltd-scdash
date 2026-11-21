import { Fragment, useMemo, useRef, useState } from 'react'
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
} from 'recharts'
import master from '../data/master'
import {
  stockPlan, STATUS, WAREHOUSES, STOCK_AS_OF, STOCK_AS_OF_DATE, STOCK_IS_MOCK, Z_SERVICE, VMIN,
  LAST_RECEIPT, setLeadTime, resetLeadTime, LT_OVERRIDE,
  STOCK_RAW_BY_SKU, PHANTOM, PHANTOM_SUMMARY, setPhantomBulk, resetPhantom, SKU_MAP,
  BASE_AS_OF, BASE_SUMMARY, SHOPEE_STOCK_BY_SKU,
  PHANTOM_SHARED, PHANTOM_SHARED_META, PHANTOM_HAS_LOCAL,
} from '../lib/metrics'
import { exportRowsXlsx, exportJson } from '../lib/masterFile'
import {
  pushPhantom, fetchPhantom, fetchPhantomLog, cloudMeta, deviceName, setDeviceName,
} from '../lib/cloud'

/* đọc một lần lúc dựng module: dùng cho dải cảnh báo ở đầu màn */
const CLOUD = cloudMeta()

const fmtTime = s => {
  if (!s) return '—'
  const d = new Date(String(s).replace(' ', 'T'))
  return isNaN(d) ? '—' : d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit',
    year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}
import { trieu, num, pct } from '../lib/format'
import { useDrill } from '../app/drill'
import './stock.css'

const WH_COLOR = ['#353E99', '#5C67C4', '#8E96DC', '#C3C0D7']
const TABS = [
  ['overview', '▦', 'Tổng quan tồn kho'],
  ['detail', '≡', 'Chi tiết loại hình & SKU'],
  ['action', '⚑', 'Tổng hợp hành động'],
  ['phantom', '⚗', 'Tồn ảo trên Shopee'],
  ['setting', '⚙', 'Tham số tính toán'],
]

export default function Stock({ filters, setFilters }) {
  const [tab, setTab] = useState('overview')
  const [sttFilter, setSttFilter] = useState(null)
  const [ageFilter, setAgeFilter] = useState(null)   // lọc bảng chi tiết theo nhóm tuổi tồn
  const [tick, setTick] = useState(0)

  const d = useMemo(() => {
    const rows = stockPlan(s => {
      if (filters.nganh && s.nganh !== filters.nganh) return false
      if (filters.loaiHinh && s.className !== filters.loaiHinh) return false
      if (filters.supplier && s.brand !== filters.supplier) return false
      if (filters.q) {
        const q = filters.q.toLowerCase()
        if (!(s.sku.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))) return false
      }
      return true
    })

    const byStatus = STATUS.map(s => {
      const rs = rows.filter(r => r.stt === s.id)
      return {
        ...s, rows: rs, count: rs.length,
        classes: new Set(rs.map(r => r.className)).size,
        ton: rs.reduce((a, r) => a + r.ton, 0),
        value: rs.reduce((a, r) => a + r.value, 0),
        need: rs.reduce((a, r) => a + r.need, 0),
      }
    })

    const dim = keyFn => {
      const m = new Map()
      for (const r of rows) {
        const k = keyFn(r)
        const t = m.get(k) || { key: k, ton: 0, value: 0, wh: {}, skus: 0 }
        t.ton += r.ton; t.value += r.value; t.skus++
        for (const [w, q] of Object.entries(r.byWh)) t.wh[w] = (t.wh[w] || 0) + q
        m.set(k, t)
      }
      return [...m.values()].sort((a, b) => b.value - a.value)
    }
    const byNganh = dim(r => r.nganh)
    const byBrand = dim(r => r.brand).slice(0, 12)

    const whTotals = {}
    const whValue = {}
    for (const w of WAREHOUSES) {
      whTotals[w.code] = rows.reduce((a, r) => a + (r.byWh[w.code] || 0), 0)
      whValue[w.code] = rows.reduce((a, r) => a + (r.byWh[w.code] || 0) * r.cost, 0)
    }

    const asOf = new Date(STOCK_AS_OF_DATE)
    /* Tuổi tồn gắn thẳng vào từng dòng để bảng "Chi tiết loại hình & SKU" dùng
       chung — trước đây nó chỉ sống trong tab Tuổi tồn kho riêng, người dùng phải
       nhảy qua lại giữa hai bảng cho cùng một SKU. */
    for (const r of rows) {
      const last = LAST_RECEIPT[r.sku]
      r.lastReceipt = last || null
      r.days = last ? Math.round((asOf - new Date(last)) / 86400000) : null
      r.band = r.days == null ? 'x'
        : r.days < 90 ? 'a' : r.days < 180 ? 'b' : r.days < 365 ? 'c' : 'd'
    }
    const aged = rows.filter(r => r.ton > 0)
    const AGE_BANDS = [
      { id: 'a', label: 'Dưới 3 tháng', lo: 0, hi: 90 },
      { id: 'b', label: '3 – 6 tháng', lo: 90, hi: 180 },
      { id: 'c', label: '6 – 12 tháng', lo: 180, hi: 365 },
      { id: 'd', label: 'Trên 12 tháng', lo: 365, hi: 1e9 },
      { id: 'x', label: 'Chưa có dữ liệu nhập', lo: null, hi: null },
    ].map(b => {
      const rs = b.lo == null ? aged.filter(r => r.days == null)
        : aged.filter(r => r.days != null && r.days >= b.lo && r.days < b.hi)
      return { ...b, count: rs.length, ton: rs.reduce((a, r) => a + r.ton, 0), value: rs.reduce((a, r) => a + r.value, 0) }
    })

    const needRows = rows.filter(r => r.need > 0)
    return {
      rows, byStatus, byNganh, byBrand, whTotals, whValue, aged, AGE_BANDS, needRows,
      ton: rows.reduce((a, r) => a + r.ton, 0),
      value: rows.reduce((a, r) => a + r.value, 0),
      need: needRows.reduce((a, r) => a + r.need, 0),
      needValue: needRows.reduce((a, r) => a + r.needValue, 0),
      clearValue: rows.filter(r => r.stt >= 4).reduce((a, r) => a + r.value, 0),
      clearTon: rows.filter(r => r.stt >= 4).reduce((a, r) => a + r.ton, 0),
    }
  }, [filters, tick])

  const listRows = d.rows
    .filter(r => sttFilter == null || r.stt === sttFilter)
    /* Lọc theo nhóm tuổi thì chỉ giữ SKU ĐANG CÓ TỒN: SKU tồn 0 không có tuổi tồn
       để nói tới, và thẻ nhóm tuổi cũng chỉ đếm SKU có tồn — không đồng bộ hai chỗ
       thì thẻ báo 9 mà bảng ra 10 dòng. */
    .filter(r => ageFilter == null || (r.ton > 0 && r.band === ageFilter))
  const salesWh = WAREHOUSES.filter(w => w.type === 'Kho bán hàng')
  const storeTon = salesWh.slice(1).reduce((a, w) => a + (d.whTotals[w.code] || 0), 0)
  const otherTon = WAREHOUSES.filter(w => w.type !== 'Kho bán hàng').reduce((a, w) => a + (d.whTotals[w.code] || 0), 0)

  return (
    <div className="stk-page">
      {/* Chỉ hiện khi IN: thanh tiêu đề của app bị ẩn lúc in nên tờ giấy phải tự
          khai đang là báo cáo gì, lọc theo gì, số chốt tại thời điểm nào. */}
      <div className="stk-print-head">
        <h1>Báo cáo chi tiết tồn kho theo loại hình &amp; SKU</h1>
        <p>
          CÔNG TY TNHH SẢN XUẤT VÀ THƯƠNG MẠI SLEEP EXPERT · Phòng Supply Chain<br />
          Tồn theo kiểm kho ngày <b>{BASE_AS_OF}</b>, đã trừ hàng bán sau mốc ·
          {' '}{filters.nganh ? `Ngành: ${filters.nganh}` : 'Tất cả ngành hàng'} ·
          {' '}{filters.supplier ? `NCC: ${filters.supplier}` : 'Tất cả nhà cung cấp'} ·
          {' '}In ngày {new Date().toLocaleDateString('vi-VN')}
        </p>
      </div>
      <div className="scope-bar">
        INVENTORY PLANNING · {WAREHOUSES.length} KHO: {WAREHOUSES.map(w => w.name).join(' · ')} ·
        TỒN {STOCK_AS_OF} · DỰ BÁO THEO LỊCH SỬ + MÙA VỤ · SERVICE LEVEL 99%
      </div>

      <div className="m2-title">
        <span>Vận hành &amp; kế hoạch</span>
        <h2>Quản trị Tồn kho &amp; Kế hoạch đặt hàng</h2>
        <p>
          Sức bán và độ biến động lấy từ 12 tháng gần nhất · điểm đặt tính ở cấp SKU rồi cộng lên loại hình ·
          giá vốn chưa VAT{STOCK_IS_MOCK && ' · tồn kho hiện là dữ liệu giả'}
        </p>
      </div>

      <div className="m2-filter">
        <b>Phạm vi:</b>
        <label>
          Ngành hàng
          <select value={filters.nganh} onChange={e => setFilters(f => ({ ...f, nganh: e.target.value }))}>
            <option value="">Tất cả</option>
            {master.dims.nganh.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>
          Nhà cung cấp
          <select value={filters.supplier} onChange={e => setFilters(f => ({ ...f, supplier: e.target.value }))}>
            <option value="">Tất cả</option>
            {master.dims.brand.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <span className="hint">— áp dụng cho toàn bộ trang: KPI, biểu đồ, kế hoạch đặt, bảng chi tiết</span>
      </div>

      {/* Nói rõ tồn đang tính theo cách nào — đổi nguồn tồn mà không khai ra thì
          người đọc vẫn tưởng đang xem số Shopee. */}
      <div className="base-banner">
        <span className="tag">TỒN TÍNH TỪ KIỂM KHO</span>
        <span>
          Đầu kỳ <b>{num(BASE_SUMMARY.dauKy + BASE_SUMMARY.store)}</b> unit theo file kiểm kho
          ngày <b>{BASE_AS_OF}</b>
          {BASE_SUMMARY.ban > 0
            ? <> · đã bán sau mốc <b>{num(BASE_SUMMARY.ban)}</b>
                {BASE_SUMMARY.banNgoai > 0 && <> (trong đó {num(BASE_SUMMARY.banNgoai)} ngoài sàn)</>}</>
            : <> · chưa phát sinh bán sau mốc</>}
          {' '}→ <b>tồn hiện tại {num(BASE_SUMMARY.ton)}</b> unit bán được
          {BASE_SUMMARY.store > 0 && <> + {num(BASE_SUMMARY.store)} ở kho không bán được</>}.
          {' '}Shopee đang báo <b>{num(BASE_SUMMARY.shopee)}</b> unit —
          {BASE_SUMMARY.lech === 0 ? ' khớp.' : <> lệch <b>{BASE_SUMMARY.lech > 0 ? '+' : ''}{num(BASE_SUMMARY.lech)}</b>, số Shopee KHÔNG dùng để tính.</>}
          {BASE_SUMMARY.over > 0 && (
            <em> ⚠ {num(BASE_SUMMARY.over)} unit bán nhiều hơn tồn đầu kỳ — kiểm kho thiếu
              hoặc có nhập hàng sau mốc chưa khai.</em>
          )}
        </span>
      </div>

      {PHANTOM_SUMMARY.on && (
        <div className="ph-banner">
          <b>Đang trừ tồn ảo</b>
          <span>
            {num(PHANTOM_SUMMARY.count)} SKU khai bơm {num(PHANTOM_SUMMARY.declared)} unit trên Shopee
            (Shopee đang hiển thị {num(PHANTOM_SUMMARY.shopee)} unit).{' '}
            <b>Từ {BASE_AS_OF} tồn tính theo kiểm kho nên số này KHÔNG còn trừ vào tồn thật</b> —
            giữ lại để biết Shopee đang treo bao nhiêu hàng ảo.
            {' '}Nguồn: <b>{CLOUD?.ok === false ? 'lưu tạm tại máy (mất kết nối đám mây)' : 'đám mây, dùng chung mọi máy'}</b>
            {CLOUD?.at ? <> · sửa cuối {fmtTime(CLOUD.at)}{CLOUD.by ? ` bởi ${CLOUD.by}` : ''}</> : null}.
            {PHANTOM_SUMMARY.vuotShopee > 0 && (
              <em> ⚠ {num(PHANTOM_SUMMARY.vuotShopee)} unit khai nhiều hơn tồn Shopee đang có — cần soát lại.</em>
            )}
          </span>
          <button className="xls-btn" onClick={() => setTab('phantom')}>Xem &amp; sửa</button>
        </div>
      )}

      {/* Mỗi thẻ nói GIÁ VỐN trước rồi mới tới số unit — tiền đọng mới là thứ cần
          quyết, số lượng chỉ để biết quy mô. Giá vốn GỒM cả kho lưu trữ (hàng
          trưng bày / hàng lỗi vẫn là tiền đã bỏ ra), còn "tồn khả dụng" thì không. */}
      <div className="m2-kpis stk-kpis">
        <div className="tong">
          <span>Tồn tổng · giá vốn</span>
          <strong>{trieu(d.value)}<em>triệu</em></strong>
          <small>{num(d.ton + otherTon)} unit · {d.rows.length} SKU — trong đó {num(d.ton)} bán
            được, {num(otherTon)} ở kho lưu trữ</small>
        </div>
        {WAREHOUSES.map(w => (
          <div key={w.code} className={w.type === 'Kho bán hàng' ? '' : 'luu-tru'}>
            <span>{w.name}</span>
            <strong>{trieu(d.whValue[w.code] || 0)}<em>triệu</em></strong>
            {/* Chú thích theo ĐÚNG kho: trước đây mọi kho không bán được đều bị gán
                chữ "hàng lỗi/trưng bày", nên kho ký gửi cũng bị ghi nhầm như vậy. */}
            <small>
              {num(d.whTotals[w.code] || 0)} unit
              {w.type === 'Kho bán hàng' ? ''
                : /ký gửi/i.test(w.name) ? ' · hàng gửi tại khách, chưa bán — không tính vào tồn khả dụng'
                  : ' · hàng lỗi/trưng bày — không tính vào tồn khả dụng'}
            </small>
          </div>
        ))}
      </div>
      {/* Thẻ theo kho là số KIỂM KHO: hàng bán sau mốc không biết đi ra từ kho nào
          (Shopee không trả kho xuất), nên không phân bổ bừa — nói thẳng chênh lệch. */}
      {d.ton + otherTon !== WAREHOUSES.reduce((a, w) => a + (d.whTotals[w.code] || 0), 0) && (
        <p className="stk-note">
          Thẻ theo từng kho là số tại lần kiểm kho {BASE_AS_OF} (tổng{' '}
          {num(WAREHOUSES.reduce((a, w) => a + (d.whTotals[w.code] || 0), 0))} unit ·{' '}
          {trieu(WAREHOUSES.reduce((a, w) => a + (d.whValue[w.code] || 0), 0))} triệu). Chênh với
          thẻ Tồn tổng đúng bằng phần đã bán sau mốc — Shopee không cho biết hàng đi ra từ kho
          nào nên không phân bổ về kho.
        </p>
      )}

      <div className="stt-row">
        {d.byStatus.map(s => (
          <button key={s.id} className={'stt-box b' + s.id + (sttFilter === s.id ? ' on' : '')}
            onClick={() => { setSttFilter(sttFilter === s.id ? null : s.id); setTab('detail') }}>
            <span>{s.icon} {s.label}</span>
            <b>{s.count}</b>
          </button>
        ))}
      </div>

      <div className="m2-tabs">
        {TABS.map(([k, ic, l]) => (
          <button key={k} className={'m2-tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>
            <i className="tab-ic">{ic}</i>{l}
          </button>
        ))}
        <span className="spacer" />
        <button className="xls-btn" onClick={() => window.print()}>⬇ Xuất / In</button>
      </div>

      {tab === 'overview' && (
        <>
          <div className="stk-top">
            <DimTable rows={d.byNganh} whTotals={d.whTotals} totalTon={d.ton} totalValue={d.value} />
            <CoverPanel rows={d.byNganh} plan={d.rows} aged={d.aged} />
          </div>

          <div className="grid-2">
            <WarehouseDonut whTotals={d.whTotals} total={d.ton} byNganh={d.byNganh} />
            <SupplierStockChart rows={d.byBrand} />
          </div>
        </>
      )}

      {tab === 'detail' && (
        <div className="m2-panel">
          <div className="m2-head">
            <div>
              <h3>Chi tiết tồn kho theo loại hình &amp; SKU</h3>
              <p>
                {sttFilter != null ? `Đang lọc trạng thái: ${STATUS[sttFilter].icon} ${STATUS[sttFilter].label} · ` : ''}
                {ageFilter != null ? `Đang lọc tuổi tồn: ${d.AGE_BANDS.find(b => b.id === ageFilter)?.label} · ` : ''}
                SS = {Z_SERVICE} × σ × √(LT/30) · ROP = sức bán × LT/30 + SS · Mức đặt tới = ROP + 1 tháng nhu cầu ·
                tuổi tồn tính từ lần nhận hàng gần nhất trong dữ liệu PO đến {STOCK_AS_OF}
              </p>
            </div>
            {(sttFilter != null || ageFilter != null) && (
              <div className="tools">
                <button className="link-btn"
                  onClick={() => { setSttFilter(null); setAgeFilter(null) }}>Bỏ lọc</button>
              </div>
            )}
          </div>
          {/* Dải nhóm tuổi: gộp từ tab "Tuổi tồn kho" cũ. Bấm để lọc luôn bảng bên
              dưới — trước đây hai bảng tách rời nên phải tự dò SKU qua lại. */}
          <div className="age-grid">
            {d.AGE_BANDS.map(b => (
              <button key={b.id} type="button"
                className={'age-card' + (b.id === 'd' ? ' warn' : '') + (ageFilter === b.id ? ' on' : '')}
                onClick={() => setAgeFilter(ageFilter === b.id ? null : b.id)}>
                <span>{b.label}</span><strong>{b.count}</strong>
                <small>{num(b.ton)} unit · {trieu(b.value)} triệu</small>
              </button>
            ))}
          </div>
          <DetailTable rows={listRows} />
        </div>
      )}

      {tab === 'action' && (
        <div className="m2-panel">
          <div className="m2-head">
            <div>
              <h3>Tổng hợp hành động theo trạng thái báo động</h3>
              <p>
                Ngưỡng “tháng bán còn” theo nhóm ngành — Nệm: khẩn &lt;0,5 · OK ≤1,5 · cao 1,5–3 · chậm 3–6 · báo động &gt;6
                {' '}| Chăn ga / Gối: khẩn &lt;1 · OK ≤2 · cao 2–4 · chậm 4–6 · báo động &gt;6 | Phụ kiện: báo động &gt;12
              </p>
            </div>
          </div>
          <div className="m2-tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Trạng thái</th><th className="num">SKU</th><th className="num">Loại hình</th>
                  <th className="num">Tồn (u)</th><th className="num">Giá vốn (triệu)</th>
                  <th className="num">Cần đặt (u)</th><th>Hành động</th>
                </tr>
              </thead>
              <tbody>
                {d.byStatus.map(s => (
                  <tr key={s.id}>
                    <td className={'stt-cell c' + s.id}><b>{s.icon} {s.label}</b></td>
                    <td className="num strong">{s.count}</td>
                    <td className="num">{s.classes}</td>
                    <td className="num">{num(s.ton)}</td>
                    <td className="num">{trieu(s.value)}</td>
                    <td className="num">{s.need > 0 ? <b className="need">{num(s.need)}</b> : <span className="dim">—</span>}</td>
                    <td className="act-txt">{s.act}</td>
                  </tr>
                ))}
                <tr className="tot sum-row">
                  <td><b>📦 Tổng cần đặt</b><small>SKU đang bán, sức bán ≥ {VMIN} u/tháng</small></td>
                  <td className="num">{d.needRows.length}</td><td className="num" /><td className="num" />
                  <td className="num">{trieu(d.needValue)}</td>
                  <td className="num strong need">{num(d.need)} u</td>
                  <td className="act-txt">Chi tiết ở màn Forecast &amp; Kế hoạch, tab “Kế hoạch đặt hàng”.</td>
                </tr>
                <tr className="tot sum-row">
                  <td><b>⛔ Giá vốn cần clear</b><small>nhóm bán chậm + tồn chết</small></td>
                  <td className="num" /><td className="num" />
                  <td className="num">{num(d.clearTon)}</td>
                  <td className="num strong need">{trieu(d.clearValue)}</td>
                  <td className="num" />
                  <td className="act-txt">Vốn đọng — ưu tiên khuyến mãi, điều chuyển kho hoặc thanh lý.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'phantom' && <PhantomPanel />}
      {tab === 'setting' && <SettingPanel onChange={() => setTick(t => t + 1)} rows={d.rows} />}
    </div>
  )
}

/* Toàn bộ SKU đang tồn, gộp 3 cấp: Ngành → Sản phẩm (loại hình) → SKU */
const AGE_OF = days => {
  if (days == null) return { id: 'x', label: 'Chưa có dữ liệu nhập', cls: 'x' }
  if (days < 90) return { id: 'a', label: 'Dưới 3 tháng', cls: 'a' }
  if (days < 180) return { id: 'b', label: '3 – 6 tháng', cls: 'b' }
  if (days < 365) return { id: 'c', label: '6 – 12 tháng', cls: 'c' }
  return { id: 'd', label: 'Trên 12 tháng', cls: 'd' }
}

function WarehouseDonut({ whTotals, total, byNganh }) {
  const data = WAREHOUSES.map((w, i) => ({
    code: w.code, name: w.name, type: w.type,
    value: whTotals[w.code] || 0,
    share: total > 0 ? (whTotals[w.code] || 0) / total : 0,
    fill: WH_COLOR[i % WH_COLOR.length],
  })).filter(x => x.value > 0)

  const lead = byNganh[0]

  return (
    <div className="m2-panel">
      <div className="m2-head">
        <div>
          <h3>Cơ cấu tồn theo kho</h3>
          <p>Số lượng unit đang nằm ở từng kho · tỷ trọng trên tổng tồn</p>
        </div>
      </div>

      <div className="donut-wrap">
        <div className="donut-chart">
          <ResponsiveContainer>
            <PieChart>
              <Pie data={data} dataKey="value" nameKey="code" innerRadius="62%" outerRadius="88%"
                paddingAngle={2} stroke="#fff" strokeWidth={2} startAngle={90} endAngle={-270}>
                {data.map(x => <Cell key={x.code} fill={x.fill} />)}
              </Pie>
              <Tooltip contentStyle={{ border: '1px solid #DEE0EC', borderRadius: 8, fontSize: 11 }}
                formatter={(v, n, p) => [`${num(v)} unit · ${pct(p.payload.share, 0)}`, p.payload.name]} />
            </PieChart>
          </ResponsiveContainer>
          <div className="donut-center">
            <b>{num(total)}</b>
            <span>unit tồn</span>
          </div>
        </div>

        <ul className="donut-legend">
          {data.map(x => (
            <li key={x.code}>
              <i style={{ background: x.fill }} />
              <div className="dl-name">
                <b>{x.code}</b>
                <small>{x.name}</small>
              </div>
              <div className="dl-num">
                <b>{num(x.value)}</b>
                <small>{pct(x.share, 0)}</small>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="donut-note">
        {data[0] && <>Tập trung {pct(data[0].share, 0)} tại {data[0].name}</>}
        {lead && <> · ngành chiếm nhiều vốn nhất là {lead.key} với {trieu(lead.value)} triệu</>}
      </p>
    </div>
  )
}

/* Tồn theo nhà cung cấp: bar ngang để tên đọc thẳng, giá trị ghi cạnh thanh */
function SupplierStockChart({ rows }) {
  if (!rows.length) return null
  const data = rows.map((r, i) => ({
    rank: i + 1, name: r.key, ton: r.ton, value: r.value / 1e6, skus: r.skus,
  }))
  const max = Math.max(...data.map(x => x.ton))

  const Label = ({ x, y, width, height, index }) => {
    const r = data[index]
    if (!r || x == null || width == null) return null
    return (
      <text x={x + width + 9} y={y + height / 2 + 3.5} fontSize="10" fill="#4A5285">
        <tspan fontWeight="700" fill="#1B2050">{num(r.ton)}</tspan>
        <tspan dx="3" fontSize="8.5" fill="#8E93B5">unit</tspan>
        <tspan dx="7" fill="#8E93B5">·</tspan>
        <tspan dx="7" fontWeight="700" fill="#D97706">{num(Math.round(r.value))}</tspan>
        <tspan dx="3" fontSize="8.5" fill="#8E93B5">triệu</tspan>
      </text>
    )
  }

  const NameTick = ({ x, y, payload }) => {
    const r = data[payload?.index]
    if (!r) return null
    return (
      <g transform={`translate(${x},${y})`}>
        <text x={-8} y={-1} textAnchor="end" fontSize="10" fill="#1B2050" fontWeight="600">{r.name}</text>
        <text x={-8} y={10} textAnchor="end" fontSize="8.5" fill="#8E93B5">{r.skus} SKU còn tồn</text>
      </g>
    )
  }

  return (
    <div className="m2-panel">
      <div className="m2-head">
        <div>
          <h3>Tồn theo nhà cung cấp</h3>
          <p>Thanh = số lượng unit · số cam bên phải = giá vốn tồn tương ứng (triệu, chưa VAT)</p>
        </div>
      </div>
      <div className="chart" style={{ height: Math.max(200, data.length * 40 + 34) }}>
        <ResponsiveContainer>
          <BarChart data={data} layout="vertical" margin={{ top: 4, right: 132, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="#E7E9F3" horizontal={false} />
            <XAxis type="number" domain={[0, max * 1.02]} tick={{ fontSize: 9, fill: '#8E93B5' }}
              tickLine={false} axisLine={{ stroke: '#E7E9F3' }} tickFormatter={v => num(v)} />
            <YAxis type="category" dataKey="name" width={150} tickLine={false} axisLine={false} tick={NameTick} />
            <Tooltip cursor={{ fill: '#F1F3FA' }}
              contentStyle={{ border: '1px solid #DEE0EC', borderRadius: 8, fontSize: 11 }}
              formatter={(v, n, p) => [`${num(v)} unit · ${num(Math.round(p.payload.value))} triệu`, p.payload.name]} />
            <Bar dataKey="ton" radius={[0, 3, 3, 0]} maxBarSize={18} label={<Label />}>
              {data.map((r, i) => <Cell key={r.name} fill={i === 0 ? '#353E99' : '#5C67C4'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

/* Bảng gộp: mỗi ô kho hiển thị số lượng ở dòng trên, giá vốn và tỷ trọng ở dòng dưới */
function DimTable({ rows, whTotals, totalTon, totalValue }) {
  const [basis, setBasis] = useState('value')
  const valOf = r => (basis === 'value' ? r.value : r.ton)
  const total = basis === 'value' ? totalValue : totalTon
  const whValue = (r, w) => (r.ton > 0 ? (r.value * (r.wh[w] || 0)) / r.ton : 0)

  return (
    <div className="m2-panel">
      <div className="m2-head">
        <div>
          <h3>Tồn kho theo ngành hàng &amp; kho</h3>
          <p>Mỗi ô: số lượng unit ở dòng trên · giá vốn quy đổi và tỷ trọng trong nội bộ ngành ở dòng dưới</p>
        </div>
        <div className="tools basis-switch">
          <span>Tỷ trọng theo</span>
          <button className={'chip' + (basis === 'value' ? ' on' : '')} onClick={() => setBasis('value')}>Giá vốn</button>
          <button className={'chip' + (basis === 'ton' ? ' on' : '')} onClick={() => setBasis('ton')}>Số lượng</button>
        </div>
      </div>
      <div className="m2-tablewrap">
        <table className="dim-tb">
          <thead>
            <tr>
              <th>Ngành</th>
              {/* Hiện tên kho ngay dưới mã: người không thuộc mã vẫn biết đó là kho nào */}
              {WAREHOUSES.map(w => (
                <th key={w.code} className={`num wh-col${w.sell === false ? ' store' : ''}`}
                  title={w.sell === false
                    ? `${w.name} — không tính vào tồn khả dụng`
                    : `${w.name} — kho bán hàng`}>
                  {w.code}<i>{w.name}</i>
                </th>
              ))}
              <th className="num">Tổng (u)</th>
              <th className="num">Giá vốn (tr)</th>
              <th>Tỷ trọng {basis === 'value' ? 'vốn' : 'SL'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key}>
                <td><b>{r.key}</b><small>{r.skus} SKU</small></td>
                {WAREHOUSES.map(w => {
                  const q = r.wh[w.code] || 0
                  const share = r.ton > 0 ? q / r.ton : 0
                  if (!q) return <td key={w.code} className="num"><span className="dim">0</span></td>
                  return (
                    <td key={w.code} className="num heat">
                      <i style={{ '--h': Math.min(0.28, share * 0.32) }} />
                      <span>{num(q)}</span>
                      <em>{trieu(whValue(r, w.code))} tr · {pct(share, 0)}</em>
                    </td>
                  )
                })}
                <td className="num strong">{num(r.ton)}</td>
                <td className="num strong">{trieu(r.value)}</td>
                <td className="share-cell">
                  <i style={{ width: `${total > 0 ? (valOf(r) / total) * 100 : 0}%` }} />
                  <em>{pct(total > 0 ? valOf(r) / total : 0, 0)}</em>
                </td>
              </tr>
            ))}
            <tr className="tot">
              <td><b>TỔNG</b></td>
              {WAREHOUSES.map(w => {
                const q = whTotals[w.code] || 0
                const v = rows.reduce((a, r) => a + whValue(r, w.code), 0)
                return (
                  <td key={w.code} className="num">
                    {num(q)}
                    <em>{trieu(v)} tr · {pct(totalTon > 0 ? q / totalTon : 0, 0)}</em>
                  </td>
                )
              })}
              <td className="num strong">{num(totalTon)}</td>
              <td className="num strong">{trieu(totalValue)}</td>
              <td className="wh-share">
                {WAREHOUSES.map(w => {
                  const v = basis === 'value'
                    ? rows.reduce((a, r) => a + whValue(r, w.code), 0)
                    : whTotals[w.code] || 0
                  return (
                    <span key={w.code} title={w.name}>
                      {w.code} <i className="wh-nm">{w.name}</i> {pct(total > 0 ? v / total : 0, 0)}
                    </span>
                  )
                })}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* Thời gian tồn kho theo ngành: còn bán được bao lâu, và đã nằm kho bao lâu */
function CoverPanel({ rows, plan, aged }) {
  const data = rows.map(r => {
    const rs = plan.filter(x => x.nganh === r.key && x.ton > 0)
    const vel = rs.reduce((a, x) => a + x.vel3, 0)
    const cover = vel > 0 ? r.ton / vel : null
    const ag = aged.filter(x => x.nganh === r.key && x.days != null)
    const wAge = ag.reduce((a, x) => a + x.days * x.ton, 0)
    const wTon = ag.reduce((a, x) => a + x.ton, 0)
    const limit = r.key === 'Nệm' ? 3 : r.key === 'Phụ Kiện' ? 12 : 4
    return {
      key: r.key, ton: r.ton, value: r.value,
      cover: cover == null ? null : Math.min(cover, 36),
      coverRaw: cover,
      age: wTon > 0 ? Math.round(wAge / wTon) : null,
      limit,
      over: cover != null && cover > limit,
    }
  }).sort((a, b) => (b.coverRaw ?? 0) - (a.coverRaw ?? 0))

  const max = Math.max(6, ...data.map(x => x.cover ?? 0))

  return (
    <div className="m2-panel">
      <div className="m2-head">
        <div>
          <h3>Thời gian tồn kho theo ngành</h3>
          <p>
            Thanh = số tháng còn bán được với sức bán 3 tháng gần nhất · vạch đứt = ngưỡng an toàn của ngành ·
            cột phải = số ngày trung bình kể từ lần nhập gần nhất
          </p>
        </div>
      </div>

      <div className="cover-list">
        {data.map(r => (
          <div key={r.key} className={'cover-row' + (r.over ? ' over' : '')}>
            <div className="cv-name">
              <b>{r.key}</b>
              <small>{num(r.ton)} u · {trieu(r.value)} tr</small>
            </div>
            <div className="cv-bar">
              <i style={{ width: `${r.cover == null ? 0 : (r.cover / max) * 100}%` }} />
              <u style={{ left: `${Math.min(100, (r.limit / max) * 100)}%` }} title={`Ngưỡng ${r.limit} tháng`} />
              <span>{r.coverRaw == null ? '—' : `${r.coverRaw >= 36 ? '36+' : r.coverRaw.toFixed(1)} tháng`}</span>
            </div>
            <div className="cv-age">
              {r.age == null ? <span className="dim">—</span> : <><b>{num(r.age)}</b><small>ngày</small></>}
            </div>
          </div>
        ))}
      </div>

      <p className="cover-note">
        Ngưỡng an toàn: Nệm 3 tháng · Chăn ga, Gối, Bộ chăn ga 4 tháng · Phụ kiện 12 tháng.
        Ngành vượt ngưỡng được tô cam — đó là nơi vốn đang nằm lâu hơn mức cần thiết.
      </p>
    </div>
  )
}

const AGE_LB = { a: 'Dưới 3 tháng', b: '3–6 tháng', c: '6–12 tháng', d: 'Trên 12 tháng', x: 'Chưa có dữ liệu nhập' }

const fmtDate = s => {
  if (!s) return <span className="dim">—</span>
  const d = new Date(s)
  return isNaN(d) ? <span className="dim">—</span>
    : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/* Ô tuổi tồn: số ngày + chấm màu theo nhóm. `lau` = dòng loại hình, đang hiện
   SKU GIÀ NHẤT trong nhóm chứ không phải trung bình -> nói rõ trong tooltip. */
function AgeCell({ days, band, lau }) {
  if (days == null) return <span className="dim" title="Chưa có dữ liệu nhập trong PO">—</span>
  return (
    <span className={`age-pill b-${band}`}
      title={`${AGE_LB[band]}${lau ? ' — SKU nằm lâu nhất trong loại hình này' : ''}`}>
      {num(days)}<i>ngày</i>
    </span>
  )
}

function DetailTable({ rows }) {
  if (!rows.length) return <p className="empty">Không có SKU nào trong phạm vi này.</p>
  const byType = new Map()
  for (const r of rows) {
    const t = byType.get(r.className)
      || { key: r.className, nganh: r.nganh, rows: [], ton: 0, value: 0, need: 0, byWh: {},
            days: null, band: 'x', lastReceipt: null }
    t.rows.push(r); t.ton += r.ton; t.value += r.value; t.need += r.need
    for (const [wh, q] of Object.entries(r.byWh || {})) t.byWh[wh] = (t.byWh[wh] || 0) + q
    /* Ở cấp loại hình lấy dòng GIÀ NHẤT, không lấy trung bình: trung bình tuổi tồn
       che mất đúng thứ cần thấy là lô hàng nằm lâu nhất. */
    if (r.days != null && (t.days == null || r.days > t.days)) {
      t.days = r.days; t.band = r.band; t.lastReceipt = r.lastReceipt
    }
    byType.set(r.className, t)
  }
  const groups = [...byType.values()].sort((a, b) => b.value - a.value)
  return <TypeGroups groups={groups} />
}

function TypeGroups({ groups }) {
  const { open: drill } = useDrill()
  const [open, setOpen] = useState(() => new Set(groups.slice(0, 3).map(g => g.key)))
  const toggle = k => setOpen(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n })
  return (
    <>
    <div className="group-ctrl">
      <button className="xls-btn" onClick={() => setOpen(new Set(groups.map(g => g.key)))}>▼ Mở tất cả</button>
      <button className="xls-btn" onClick={() => setOpen(new Set())}>▶ Đóng tất cả</button>
    </div>
    <div className="m2-tablewrap tall">
      <table>
        <thead>
          <tr>
            <th>Loại hình / SKU</th><th>Trạng thái</th>
            {/* Tồn tách theo từng kho. WH kho lưu trữ (hàng lỗi) vẫn hiện để biết hàng
                đang nằm đâu, nhưng KHÔNG cộng vào "Tồn khả dụng" — nên tổng các cột kho
                sẽ lớn hơn cột Tồn khả dụng đúng bằng phần nằm ở kho lưu trữ. */}
            {WAREHOUSES.map(w => (
              <th key={w.code} className={`num wh-col${w.type === 'Kho bán hàng' ? '' : ' store'}`}
                title={w.type === 'Kho bán hàng'
                  ? `${w.name} — kho bán hàng, có tính vào tồn khả dụng`
                  : `${w.name} — ${w.type}, KHÔNG tính vào tồn khả dụng`}>
                {w.code}<i>{w.name}</i>
              </th>
            ))}
            <th className="num">Tồn khả dụng</th><th className="num">Giá vốn</th>
            <th>Nhập gần nhất</th><th className="num">Tuổi tồn</th>
            <th className="num">Sức bán 3T</th><th className="num">σ tháng</th><th className="num">Tháng bán còn</th>
            <th className="num">SS</th><th className="num">ROP</th><th className="num">Cần đặt</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(g => (
            <Fragment key={g.key}>
              <tr className="grp" onClick={() => toggle(g.key)}>
                {/* Ô tên: mũi tên mở/đóng cố định chiều rộng để các hàng thẳng cột,
                    ngành thành chip nhỏ, và "phân tích sâu" rút thành một nút ↗ chỉ
                    hiện khi rê chuột — trước đây 12 dòng chữ gạch chân giống hệt nhau
                    lặp xuống cả bảng, hút hết mắt khỏi chính cái tên loại hình. */}
                <td className="nm-cell">
                  <div className="nm-top">
                    <span className="caret" aria-hidden>{open.has(g.key) ? '▾' : '▸'}</span>
                    <b>{g.key}</b>
                    <button type="button" className="drill-btn"
                      title={`Xem phân tích sâu: ${g.key}`}
                      onClick={e => { e.stopPropagation(); drill(g.key) }}>↗</button>
                  </div>
                  <small><span className="ng-chip">{g.nganh}</span>{g.rows.length} SKU</small>
                </td>
                <td />
                {WAREHOUSES.map(w => (
                  <td key={w.code} className={`num wh-col${w.type === 'Kho bán hàng' ? '' : ' store'}`}>
                    {g.byWh[w.code] ? num(g.byWh[w.code]) : <span className="dim">—</span>}
                  </td>
                ))}
                <td className="num strong">{num(g.ton)}</td>
                <td className="num">{trieu(g.value)}</td>
                <td className="sm">{fmtDate(g.lastReceipt)}</td>
                <td className="num"><AgeCell days={g.days} band={g.band} lau /></td>
                <td className="num" colSpan={5} />
                <td className="num">{g.need > 0 ? <b className="need">{num(g.need)}</b> : <span className="dim">—</span>}</td>
              </tr>
              {open.has(g.key) && g.rows.sort((a, b) => a.stt - b.stt || b.value - a.value).map(r => (
                <tr key={r.sku} className="child">
                  <td className="nm-cell">
                    <b>{r.name}</b>
                    <small><span className="sku-code">{r.sku}</span>LT {r.LT} ngày</small>
                  </td>
                  <td><span className={'pri p' + r.stt}>{STATUS[r.stt].icon} {STATUS[r.stt].label}</span></td>
                  {WAREHOUSES.map(w => (
                    <td key={w.code} className={`num wh-col${w.type === 'Kho bán hàng' ? '' : ' store'}`}>
                      {r.byWh?.[w.code] ? num(r.byWh[w.code]) : <span className="dim">—</span>}
                    </td>
                  ))}
                  <td className="num strong">{num(r.ton)}</td>
                  <td className="num">{trieu(r.value)}</td>
                  <td className="sm">{fmtDate(r.lastReceipt)}</td>
                  <td className="num"><AgeCell days={r.days} band={r.band} /></td>
                  <td className="num">{r.vel3.toFixed(1)}</td>
                  <td className="num">{r.sd.toFixed(1)}</td>
                  <td className="num">{r.ml >= 60 ? '60+' : r.ml.toFixed(1)}</td>
                  <td className="num">{num(r.ss)}</td>
                  <td className="num">{num(r.rop)}</td>
                  <td className="num">{r.need > 0 ? <b className="need">{num(r.need)}</b> : <span className="dim">—</span>}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
    </>
  )
}

function SettingPanel({ onChange, rows }) {
  const [, force] = useState(0)
  const sups = master.suppliers.map(s => s.name)
  const usedBy = s => rows.filter(r => r.brand === s).length
  return (
    <div className="m2-panel">
      <div className="m2-head">
        <div>
          <h3>Tham số tính toán</h3>
          <p>Master Data chưa khai lead time nên hệ thống tạm dùng 30 ngày. Sửa ở đây thì SS, ROP, mức đặt tới tính lại ngay và lưu tại máy.</p>
        </div>
        <div className="tools">
          <button className="xls-btn" onClick={() => { resetLeadTime(); onChange(); force(x => x + 1) }}>Về mặc định</button>
        </div>
      </div>
      <div className="lt-grid">
        {sups.map(s => (
          <label key={s} className="lt-item">
            <span>{s}</span>
            <input type="number" min="1" max="365" value={LT_OVERRIDE[s] ?? 30}
              onChange={e => { setLeadTime(s, Math.max(1, +e.target.value || 1)); onChange(); force(x => x + 1) }} />
            <small>{usedBy(s)} SKU đang tính theo mức này</small>
          </label>
        ))}
      </div>
      <div className="formula">
        <b>Công thức đang áp dụng</b>
        <ul>
          <li>Safety stock = {Z_SERVICE} × σ × √(LT ÷ 30) — hệ số {Z_SERVICE} ứng với mức phục vụ 99%</li>
          <li>Điểm đặt lại (ROP) = sức bán 3 tháng × (LT ÷ 30) + Safety stock</li>
          <li>Mức đặt tới = ROP + một tháng nhu cầu</li>
          <li>Cần đặt = mức đặt tới − tồn hiện có, làm tròn lên bội số MOQ</li>
          <li>Chỉ đề xuất đặt khi sức bán 3 tháng ≥ {VMIN} unit/tháng</li>
        </ul>
      </div>
    </div>
  )
}

/* ============================================================
   TỒN ẢO TRÊN SHOPEE
   Shopee được bơm thêm tồn để chạy chiến dịch nên số API trả về cao hơn thực tế.
   Khai số đã bơm ở đây, hệ thống trừ ra tại nguồn nên toàn bộ ROP, mức đặt tới,
   số tháng bán còn, giá vốn tồn và tồn chết đều tính trên tồn thật.
   ============================================================ */
function PhantomPanel() {
  const [draft, setDraft] = useState(() => {
    const o = {}
    for (const [k, v] of Object.entries(PHANTOM)) o[k] = String(v)
    return o
  })
  const [view, setView] = useState('stock')   // stock | declared | all
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [meta, setMeta] = useState(() => cloudMeta())
  const [dev, setDev] = useState(() => deviceName())
  const [log, setLog] = useState(null)
  const fileRef = useRef(null)

  const sharedCount = Object.keys(PHANTOM_SHARED).length

  const all = useMemo(() => {
    const skus = new Set([...Object.keys(STOCK_RAW_BY_SKU), ...Object.keys(PHANTOM),
      ...Object.keys(PHANTOM_SHARED)])
    return [...skus].map(sku => {
      const s = SKU_MAP[sku] || {}
      return {
        sku,
        name: s.name || '(không có trong Master Data)',
        nganh: s.nganh || '—',
        className: s.className || '—',
        raw: SHOPEE_STOCK_BY_SKU[sku] || 0,   // tồn ảo là chuyện của Shopee, không phải tồn kiểm kho
        shared: PHANTOM_SHARED[sku] || 0,
      }
    }).sort((a, b) => b.raw - a.raw || a.sku.localeCompare(b.sku))
  }, [])

  const rows = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return all.filter(r => {
      if (view === 'stock' && r.raw <= 0 && !draft[r.sku]) return false
      if (view === 'declared' && !(+draft[r.sku] > 0)) return false
      if (kw && !(r.sku.toLowerCase().includes(kw) || r.name.toLowerCase().includes(kw))) return false
      return true
    })
  }, [all, view, q, draft])

  /* xem trước tác động ngay khi gõ, chưa cần lưu */
  const prev = useMemo(() => {
    let declared = 0, cut = 0, over = 0, n = 0
    for (const r of all) {
      const ph = Math.max(0, Math.round(+draft[r.sku] || 0))
      if (!ph) continue
      n++; declared += ph
      cut += Math.min(ph, r.raw)
      over += Math.max(0, ph - r.raw)
    }
    const raw = all.reduce((a, r) => a + r.raw, 0)
    return { n, declared, cut, over, raw, real: raw - cut }
  }, [all, draft])

  const dirty = useMemo(() => {
    const cur = Object.fromEntries(Object.entries(PHANTOM).map(([k, v]) => [k, String(v)]))
    const clean = Object.fromEntries(
      Object.entries(draft).filter(([, v]) => +v > 0).map(([k, v]) => [k, String(Math.round(+v))]))
    return JSON.stringify(cur) !== JSON.stringify(clean)
  }, [draft])

  const set = (sku, v) => setDraft(d => ({ ...d, [sku]: v.replace(/[^\d]/g, '') }))

  const items = () => Object.fromEntries(
    Object.entries(draft).map(([k, v]) => [k, Math.round(+v || 0)]).filter(([, v]) => v > 0))

  /* Lưu = ghi lên Supabase rồi tải lại để mọi phép tính chạy trên số mới.
     Ghi thất bại thì KHÔNG lưu ngầm ở máy: như vậy sẽ tạo ra tình trạng máy này
     một số, máy khác một số mà không ai biết. Báo lỗi và để người dùng thử lại. */
  const apply = async () => {
    setBusy('save'); setMsg('')
    try {
      const r = await pushPhantom(items(), dev)
      setMsg(`Đã lưu lên đám mây: ${num(r?.n_items || 0)} SKU · ${num(r?.n_units || 0)} unit. Đang tải lại...`)
      setTimeout(() => location.reload(), 600)
    } catch (e) {
      setBusy('')
      setMsg('❌ Không lưu được lên đám mây: ' + String(e.message || e)
        + ' — số chưa được ghi, kiểm tra mạng rồi bấm lại.')
    }
  }
  const clearAll = async () => {
    setBusy('clear'); setMsg('')
    try {
      await pushPhantom({}, dev)
      setTimeout(() => location.reload(), 400)
    } catch (e) {
      setBusy('')
      setMsg('❌ Không xoá được trên đám mây: ' + String(e.message || e))
    }
  }
  const reloadFromCloud = async () => {
    setBusy('pull'); setMsg('')
    try {
      const c = await fetchPhantom()
      setDraft(Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, String(v)])))
      setMeta({ at: c.at, by: c.by, ok: true })
      setMsg(`Đã tải lại từ đám mây: ${num(Object.keys(c.items).length)} SKU.`)
    } catch (e) {
      setMsg('❌ Không tải được: ' + String(e.message || e))
    } finally { setBusy('') }
  }
  const openLog = async () => {
    setBusy('log')
    try { setLog(await fetchPhantomLog(30)) }
    catch (e) { setMsg('❌ Không đọc được lịch sử: ' + String(e.message || e)) }
    finally { setBusy('') }
  }
  const restore = async (row) => {
    setBusy('save'); setMsg('')
    try {
      await pushPhantom(row.payload || {}, dev + ' (khôi phục)')
      setTimeout(() => location.reload(), 500)
    } catch (e) {
      setBusy('')
      setMsg('❌ Không khôi phục được: ' + String(e.message || e))
    }
  }

  async function onPick(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setMsg('')
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false })
      /* Nhận file linh hoạt: dò cột SKU và cột số lượng theo tên tiêu đề.
         Nếu không có tiêu đề thì lấy cột 1 = SKU, cột 2 = số lượng. */
      const norm = s => String(s ?? '').trim().toLowerCase()
      let hi = -1, ci = 0, cq = 1
      for (let i = 0; i < Math.min(grid.length, 10); i++) {
        const r = (grid[i] || []).map(norm)
        const a = r.findIndex(x => x === 'sku' || x === 'mã sku' || x === 'ma sku')
        if (a >= 0) {
          const b = r.findIndex(x => x.includes('ảo') || x.includes('ao') || x.includes('bơm')
            || x.includes('bom') || x.includes('qty') || x.includes('số lượng') || x.includes('so luong'))
          hi = i; ci = a; cq = b >= 0 ? b : a + 1
          break
        }
      }
      const body = hi >= 0 ? grid.slice(hi + 1) : grid
      const next = {}
      let bad = 0, unknown = []
      for (const r of body) {
        const sku = String(r?.[ci] ?? '').trim()
        if (!sku) continue
        const n = Math.round(Number(String(r?.[cq] ?? '').replace(/[^\d.-]/g, '')))
        if (!Number.isFinite(n) || n <= 0) { bad++; continue }
        if (!SKU_MAP[sku] && !STOCK_RAW_BY_SKU[sku]) unknown.push(sku)
        next[sku] = n
      }
      if (!Object.keys(next).length) throw new Error('Không đọc được dòng nào có SKU và số lượng > 0')
      setDraft(Object.fromEntries(Object.entries(next).map(([k, v]) => [k, String(v)])))
      setView('declared')
      setMsg(`Đã nạp ${Object.keys(next).length} SKU từ ${f.name}`
        + (bad ? ` · bỏ qua ${bad} dòng không có số hợp lệ` : '')
        + (unknown.length ? ` · ⚠ ${unknown.length} SKU không có trong Master Data lẫn tồn Shopee: ${unknown.slice(0, 6).join(', ')}` : '')
        + '. Kiểm lại rồi bấm Lưu & áp dụng.')
    } catch (err) {
      setMsg('Lỗi đọc file: ' + (err.message || err))
    }
  }

  const K = [
    ['Tồn Shopee trả về', prev.raw, 'unit · số đã bơm'],
    ['Khai bơm ảo', prev.declared, `unit · ${prev.n} SKU`],
    ['Trừ được', prev.cut, 'unit'],
    ['Tồn thật dùng để tính', prev.real, 'unit'],
  ]

  return (
    <>
      <div className="m2-panel">
        <div className="m2-head">
          <div>
            <h3>⚗ Tồn ảo trên Shopee</h3>
            <p>
              Trên Shopee có bơm thêm số lượng tồn để chạy chiến dịch, nên con số API trả về
              là tồn <b>đã bơm</b>. Khai số đã bơm theo SKU ở đây, hệ thống trừ ra ngay tại
              nguồn — <b>ROP, mức đặt tới, số tháng bán còn, giá vốn tồn và phân loại tồn chết
              đều tính lại trên tồn thật</b>, kể cả ở màn Tổng quan và Forecast.
            </p>
          </div>
          <div className="tools">
            <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xls,.csv" hidden onChange={onPick} />
            <button className="xls-btn" onClick={() => fileRef.current?.click()}>⬆ Nhập Excel</button>
            <button className="xls-btn" onClick={() => exportRowsXlsx('Ton ao theo SKU.xlsx', {
              'Ton ao': all.map(r => ({
                SKU: r.sku, 'Tên sản phẩm': r.name, 'Ngành hàng': r.nganh,
                'Tồn Shopee': r.raw,
                'Số lượng ảo': Math.round(+draft[r.sku] || 0),
                'Tồn thật': Math.max(0, r.raw - Math.round(+draft[r.sku] || 0)),
              })),
            })}>⬇ Kết xuất Excel</button>
          </div>
        </div>

        <div className={`ph-scope ${meta?.ok === false ? 'local' : 'shared'}`}>
          <div>
            <b>
              {meta?.ok === false
                ? '⚠ Không kết nối được đám mây — đang dùng số lưu tạm tại máy'
                : '☁ Đồng bộ qua đám mây — mọi máy thấy cùng con số'}
            </b>
            <p>
              {meta?.ok === false ? (
                <>Lần đồng bộ gần nhất: {meta?.syncedAt ? fmtTime(meta.syncedAt) : 'chưa từng'}.
                  Số đang hiển thị là bản lưu tạm ở trình duyệt này (hoặc
                  <code>src/data/phantom.json</code> nếu chưa có). Có mạng thì bấm
                  <b> Tải lại từ đám mây</b>. Lưu ý: khi mất mạng, bấm Lưu sẽ báo lỗi và
                  KHÔNG ghi ngầm — để tránh mỗi máy một số mà không ai biết.</>
              ) : (
                <>Số lưu trên Supabase, máy khác mở app là thấy ngay, không cần deploy.
                  {meta?.at
                    ? <> Lần sửa cuối: <b>{fmtTime(meta.at)}</b>{meta.by ? <> bởi <b>{meta.by}</b></> : null}.</>
                    : <> Chưa có ai khai SKU nào.</>}
                  {' '}Mọi lần ghi đều lưu vết trong lịch sử và <b>khôi phục lại được</b>.</>
              )}
            </p>
            <label className="ph-dev">
              Tên máy ghi vào lịch sử
              <input value={dev} onChange={e => { setDev(e.target.value); setDeviceName(e.target.value) }}
                placeholder="VD: Máy phòng mua hàng" />
            </label>
          </div>
          <div className="acts">
            <button className="xls-btn" disabled={!!busy} onClick={reloadFromCloud}>
              {busy === 'pull' ? 'Đang tải...' : '⟳ Tải lại từ đám mây'}
            </button>
            <button className="xls-btn" disabled={!!busy} onClick={openLog}>
              {busy === 'log' ? 'Đang mở...' : '☰ Lịch sử thay đổi'}
            </button>
            <button className="xls-btn" onClick={() => exportJson('phantom.json', {
              meta: { note: PHANTOM_SHARED_META.note, updatedAt: new Date().toISOString(), updatedBy: dev },
              items: items(),
            })}>⬇ Kết xuất JSON</button>
          </div>
        </div>

        <div className="ph-kpis">
          {K.map(([k, v, u], i) => (
            <div key={k} className={i === 3 ? 'hi' : ''}>
              <span>{k}</span><strong>{num(v)}</strong><small>{u}</small>
            </div>
          ))}
        </div>

        {prev.over > 0 && (
          <p className="ph-warn">
            ⚠ Có <b>{num(prev.over)} unit</b> khai bơm nhiều hơn tồn Shopee đang có
            (ở {all.filter(r => Math.round(+draft[r.sku] || 0) > r.raw).length} SKU).
            Phần vượt không trừ được nên tồn thật của các SKU đó về 0 — kiểm lại số khai
            hoặc kéo lại tồn mới.
          </p>
        )}
        {msg && <p className="ph-msg">{msg}</p>}

        <div className="ph-bar">
          <div className="group-ctrl">
            {[['stock', 'Có tồn'], ['declared', 'Đã khai'], ['all', 'Tất cả']].map(([k, l]) => (
              <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <input className="ph-q" value={q} onChange={e => setQ(e.target.value)}
            placeholder="Tìm SKU hoặc tên sản phẩm..." />
          <span className="ph-count">{rows.length} SKU</span>
          <span className="spacer" />
          <button className="btn-primary" disabled={!dirty || !!busy} onClick={apply}>
            {busy === 'save' ? 'Đang lưu...' : dirty ? '☁ Lưu lên đám mây' : 'Đã lưu'}
          </button>
          <button className="xls-btn" disabled={!PHANTOM_SUMMARY.on || !!busy} onClick={clearAll}>
            {busy === 'clear' ? 'Đang xoá...' : 'Xoá hết khai báo'}
          </button>
        </div>

        <div className="m2-tablewrap tall">
          <table className="ph-table">
            <thead>
              <tr>
                <th>SKU</th><th>Sản phẩm</th><th>Ngành</th>
                <th className="num">Tồn Shopee</th>
                <th className="num">Bản chung</th>
                <th className="num">Số lượng ảo đã bơm</th>
                <th className="num">Tồn thật</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const ph = Math.round(+draft[r.sku] || 0)
                const real = Math.max(0, r.raw - ph)
                const over = ph > r.raw
                return (
                  <tr key={r.sku} className={over ? 'over' : ph ? 'has' : ''}>
                    <td className="mono">{r.sku}</td>
                    <td className="nm" title={r.name}>{r.name}</td>
                    <td>{r.nganh}</td>
                    <td className="num">{num(r.raw)}</td>
                    <td className={`num sh ${r.shared !== ph ? 'diff' : ''}`}>
                      {r.shared ? num(r.shared) : '—'}
                    </td>
                    <td className="num">
                      <input value={draft[r.sku] ?? ''} onChange={e => set(r.sku, e.target.value)}
                        inputMode="numeric" placeholder="0" className={over ? 'bad' : ''} />
                    </td>
                    <td className={`num b ${over ? 'bad' : ''}`}>
                      {num(real)}{over && <em> (khai vượt {num(ph - r.raw)})</em>}
                    </td>
                  </tr>
                )
              })}
              {!rows.length && <tr><td colSpan={7} className="empty">Không có SKU nào khớp</td></tr>}
            </tbody>
          </table>
        </div>

        {log && (
          <div className="ph-log">
            <div className="hd">
              <b>Lịch sử thay đổi trên đám mây</b>
              <span>Bảng lịch sử chỉ ghi thêm, không ai xoá được — nên nếu số bị sửa sai
                thì luôn khôi phục lại được</span>
              <button className="lnk" onClick={() => setLog(null)}>Đóng</button>
            </div>
            <div className="m2-tablewrap">
              <table className="ph-table">
                <thead>
                  <tr><th>Thời điểm</th><th>Máy</th><th>Việc</th>
                    <th className="num">SKU</th><th className="num">Unit</th><th /></tr>
                </thead>
                <tbody>
                  {log.map(r => (
                    <tr key={r.id}>
                      <td className="sm">{fmtTime(r.at)}</td>
                      <td>{r.actor || '—'}</td>
                      <td>{r.action === 'clear' ? 'Xoá hết' : 'Lưu'}</td>
                      <td className="num">{num(r.items)}</td>
                      <td className="num">{num(r.units)}</td>
                      <td><button className="lnk" disabled={!!busy}
                        onClick={() => restore(r)}>Khôi phục về mốc này</button></td>
                    </tr>
                  ))}
                  {!log.length && <tr><td colSpan={6} className="empty">Chưa có thay đổi nào</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="ph-note">
          Số lưu trên <b>Supabase</b>, dùng chung cho mọi máy, không cần deploy. Cột
          <b> Bản chung</b> là <code>src/data/phantom.json</code> trong repo — chỉ dùng làm
          bản dự phòng khi chưa từng đồng bộ được.
          {' '}Khi một SKU nằm nhiều kho, phần ảo trừ dần từ kho đang nhiều nhất — API không
          cho biết kho nào bị bơm.
          {' '}<b>Lưu ý bảo mật:</b> app không có đăng nhập nên khoá gọi đám mây là công khai.
          Phía database đã siết: chỉ đọc/ghi được đúng bảng tồn ảo (dữ liệu đơn hàng, giá vốn
          KHÔNG chạm tới được), mọi lần ghi đều lưu vết và khôi phục lại được.
        </p>
      </div>
    </>
  )
}
