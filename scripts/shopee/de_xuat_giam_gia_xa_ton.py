"""Soạn CHƯƠNG TRÌNH GIẢM GIÁ để xả tồn — không sửa giá niêm yết.

Vì sao dùng chương trình giảm giá thay vì update_price:
  · Shopee hiện giá gạch ngang + badge giảm % trên thumbnail → kéo tỷ lệ bấm (CTR),
    đúng chỗ đang hỏng: dòng Power X CTR 1,6% so với 3,6% của hàng bán chạy.
  · Hết đợt là giá tự về cũ, không phải sửa lại hàng chục mã.

Chỉ đưa vào đợt giảm những mã CÓ TỒN TRÊN SHOPEE. Mã có hàng trong kho mà Shopee
tồn = 0 thì giảm giá vô nghĩa — phải đồng bộ tồn trước.

    python3 scripts/shopee/de_xuat_giam_gia_xa_ton.py [--ngay 30] [--dem 0.05]
"""
import sys, os, json, math, time, argparse, datetime as dt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db
import shopee_client as sc

def model_dang_trong_dot():
    """model_id đã nằm trong một đợt giảm giá đang chạy hoặc sắp chạy.

    Shopee không cho một sản phẩm nằm trong hai đợt cùng lúc, nên phải loại ra,
    nếu không cả lệnh bị từ chối.
    """
    sc.ensure_token()
    ids, ten = set(), {}
    for st in ('ongoing', 'upcoming'):
        r = sc.call_ok('/api/v2/discount/get_discount_list', 'GET',
                       params={'discount_status': st, 'page_size': 50, 'page_no': 1})
        for d in (r.get('response') or {}).get('discount_list') or []:
            did = d['discount_id']
            page = 1
            while True:
                rr = sc.call_ok('/api/v2/discount/get_discount', 'GET',
                                params={'discount_id': did, 'page_no': page, 'page_size': 50})
                resp = rr.get('response') or {}
                for it in resp.get('item_list') or []:
                    for m in it.get('model_list') or []:
                        ids.add(int(m['model_id'])); ten[int(m['model_id'])] = d['discount_name']
                if not resp.get('more'):
                    break
                page += 1
    return ids, ten

PHI_NEM, PHI_KHAC = 0.23, 0.307

# Dòng đã bán hết cho đại lý — không bán trên sàn nữa, nên không đưa vào đợt giảm giá.
# Chốt ngày 06/12/2026 theo quyết định của chủ shop.
NGUNG_BAN_TREN_SAN = {'Power X Flow', 'Power X Fusion'}

TIM = """
with erp as (select sku, sum(qty) filter (where wh in ('WH001','WH002','WH003','WH005')) ton
             from public.stock_baseline group by 1),
shp as (select sku, sum(qty) ton from shopee.mart_stock_now group by 1),
g as (select model_sku, max(item_id) item_id, max(model_id) model_id,
             -- original_price = giá niêm yết gốc; current_price = giá sau đợt KM đang chạy
             max((payload->'price_info'->0->>'original_price')::numeric) gia_goc,
             max((payload->'price_info'->0->>'current_price')::numeric) gia_km_nay,
             max(payload->>'model_status') tt from shopee.raw_model group by 1),
b as (select sku, sum(u) sl6 from shopee.mart_sales_sku_month where ym >= '2026-06' group by 1)
select e.sku, d.name, d.class_name, e.ton, s.ton, d.unit_cost::numeric,
       g.gia_goc::numeric, g.gia_km_nay::numeric, g.item_id, g.model_id, coalesce(b.sl6,0)
from erp e join shp s on s.sku = e.sku
join shopee.dim_sku d on d.sku = e.sku
join g on g.model_sku = e.sku
left join b on b.sku = e.sku
where e.ton > 0 and s.ton > 0 and coalesce(d.unit_cost,0) > 0
  and g.gia_goc > 0 and g.tt = 'MODEL_NORMAL'
order by g.item_id
"""

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ngay', type=int, default=30, help='đợt giảm kéo dài bao nhiêu ngày')
    ap.add_argument('--dem', type=float, default=0.05,
                    help='đệm trên giá hoà vốn để bù đơn hoàn (mặc định 5%%)')
    a = ap.parse_args()

    # Đợt "CTKM - T11" đang chạy tới 10/12. Không tạo đợt chồng lên — Shopee không
    # cho một sản phẩm nằm trong hai đợt giảm giá cùng lúc. Bắt đầu ngay sau khi nó kết thúc.
    da_co, ten_dot = model_dang_trong_dot()
    print(f"Đã có {len(da_co)} phân loại nằm trong đợt đang chạy — sẽ loại khỏi đợt mới.\n")
    bat_dau = int(time.time()) + 3600
    ket_thuc = bat_dau + a.ngay * 86400
    ten = f"Xa ton bo sung {dt.date.today():%d/%m}"

    with db.connect() as cn, cn.cursor() as cur:
        cur.execute(TIM)
        rows = cur.fetchall()
        if not rows:
            print("Không mã nào vừa có tồn kho vừa có tồn Shopee."); return

        theo_item, cu_map, san_map, dong = {}, {}, {}, []
        bo_qua = []
        for sku, ten_sp, cls, ton_erp, ton_shp, von, gia_goc, gia_km, item_id, model_id, sl6 in rows:
            von, gia, gia_km = float(von), float(gia_goc), float(gia_km or gia_goc)
            phi = PHI_NEM if ten_sp.lower().startswith('nệm') else PHI_KHAC
            san = von / (1 - phi)
            muc = san * (1 + a.dem)
            km = math.ceil(muc / 1000) * 1000
            if cls in NGUNG_BAN_TREN_SAN:   # đã bán cho đại lý, gỡ khỏi sàn
                continue
            if int(model_id) in da_co:      # đang nằm trong đợt khác, Shopee cấm trùng
                continue
            if km >= gia_km:   # giá đang bán đã rẻ bằng hoặc hơn mức cần
                bo_qua.append((sku, gia_km, km)); continue
            theo_item.setdefault(int(item_id), []).append(
                {'model_id': int(model_id), 'model_promotion_price': km})
            cu_map[str(model_id)] = gia
            san_map[str(model_id)] = round(san)
            dong.append(f"{sku}  niêm yết {gia:>10,.0f} | KM nay {gia_km:>10,.0f} | "
                        f"đề xuất {km:>10,.0f}  (-{(1-km/gia)*100:.0f}% so niêm yết, "
                        f"-{(1-km/gia_km)*100:.0f}% so KM nay) tồn {int(ton_shp)}, bán6t {int(sl6)}")

        if not theo_item:
            print("Không mã nào giảm được."); return

        item_list = [{'item_id': iid, 'purchase_limit': 0, 'model_list': ml}
                     for iid, ml in theo_item.items()]
        so_model = sum(len(ml) for ml in theo_item.values())

        body = {'chuong_trinh': {'discount_name': ten,
                                 'start_time': bat_dau, 'end_time': ket_thuc},
                'item_list': item_list}
        cur.execute("""insert into shopee.agent_lenh
            (agent, loai, doi_tuong, mo_ta, ly_do, gia_tri_cu, gia_tri_moi, payload)
            values (%s,%s,%s,%s,%s,%s,%s,%s)""",
            ('b-01-dinh-gia', 'tao_giam_gia', f"{len(item_list)} listing / {so_model} phân loại",
             f"Đợt giảm giá xả tồn {a.ngay} ngày — {so_model} phân loại, "
             f"giá sàn hoà vốn + đệm {a.dem*100:.0f}%",
             'Xả tồn ở mức hoà vốn theo quyết định của chủ shop. Dùng chương trình giảm giá thay vì '
             'sửa giá niêm yết để Shopee hiện badge giảm % trên thumbnail — dòng Power X đang có '
             'CTR 1,6% so với 3,6% của hàng bán chạy, tức khách thấy mà không bấm.',
             db.J({'models': cu_map, 'san': san_map}),
             db.J({'models': {m['model_id']: m['model_promotion_price']
                              for ml in theo_item.values() for m in ml}}),
             db.J(body)))
        cn.commit()

        print(f"Đợt: {ten} · {dt.datetime.fromtimestamp(bat_dau):%d/%m %H:%M} → "
              f"{dt.datetime.fromtimestamp(ket_thuc):%d/%m %H:%M} ({a.ngay} ngày)")
        print(f"{len(item_list)} listing · {so_model} phân loại · đệm {a.dem*100:.0f}% trên giá hoà vốn\n")
        for d in sorted(dong):
            print("   ", d)
        if bo_qua:
            print(f"\nBỏ qua {len(bo_qua)} mã vì đợt KM đang chạy đã rẻ bằng hoặc hơn mức cần:")
            for s_, g_, k_ in bo_qua[:10]:
                print(f"    {s_}: đang bán {g_:,.0f}, mức cần {k_:,.0f}")
        print("\nĐã xếp 1 lệnh chờ duyệt. Chưa gửi gì lên Shopee.")

if __name__ == '__main__':
    main()
