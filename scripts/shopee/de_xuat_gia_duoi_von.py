"""Soạn lệnh tăng giá cho những phân loại đang bán DƯỚI giá vốn sau phí sàn.

Không ghi gì lên Shopee. Chỉ xếp lệnh vào shopee.agent_lenh ở trạng thái 'cho_duyet'.

    python3 scripts/shopee/de_xuat_gia_duoi_von.py

Giá sàn = giá vốn ÷ (1 − tỷ lệ phí). Bán đúng giá đó thì tiền về ví vừa đủ bằng giá vốn.
Tỷ lệ phí đo từ escrow thật: nệm 23%, hàng còn lại 30,7%.
Giá đề xuất làm tròn LÊN tới nghìn nên không bao giờ rơi xuống dưới sàn.
"""
import sys, os, json, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db
import shopee_client as sc

PHI_NEM, PHI_KHAC = 0.23, 0.307

TIM = """
with ton as (select sku, sum(qty) filter (where wh in ('WH001','WH002','WH003','WH005')) ton
             from public.stock_baseline group by 1),
g as (select model_sku, max(item_id) item_id, max(model_id) model_id,
             max((payload->'price_info'->0->>'current_price')::numeric) gia,
             max(payload->>'model_status') tt
      from shopee.raw_model group by 1)
select t.sku, d.name, t.ton, d.unit_cost::numeric, g.gia::numeric, g.item_id, g.model_id
from ton t join shopee.dim_sku d on d.sku = t.sku join g on g.model_sku = t.sku
where t.ton > 0 and coalesce(d.unit_cost,0) > 0 and g.gia > 0 and g.tt = 'MODEL_NORMAL'
  and g.gia < d.unit_cost / case when d.name ilike 'Nệm%%' then %s else %s end
order by g.item_id, t.sku
"""

def gia_san(von, ten):
    phi = PHI_NEM if ten.lower().startswith('nệm') else PHI_KHAC
    return von / (1 - phi)

def main():
    sc.ensure_token()
    with db.connect() as cn, cn.cursor() as cur:
        cur.execute(TIM, (1 - PHI_NEM, 1 - PHI_KHAC))
        rows = cur.fetchall()
        if not rows:
            print("Không mã nào đang bán dưới giá sàn. Không cần làm gì.")
            return

        # gom theo listing: update_price nhận nhiều phân loại trong một lần gọi
        theo_item = {}
        for sku, ten, ton, von, gia_db, item_id, model_id in rows:
            theo_item.setdefault(item_id, []).append(
                dict(sku=sku, ten=ten, ton=int(ton), von=float(von),
                     gia_db=float(gia_db), model_id=int(model_id)))

        n = 0
        for item_id, ms in theo_item.items():
            # đọc giá SỐNG, không tin dữ liệu ETL đã 3 tiếng
            r = sc.call_ok('/api/v2/product/get_model_list', 'GET', params={'item_id': item_id})
            song = {}
            for m in (r.get('response') or {}).get('model', []):
                pi = (m.get('price_info') or [{}])[0]
                song[int(m['model_id'])] = float(pi.get('current_price') or 0)

            price_list, cu_map, dong = [], {}, []
            for m in ms:
                gia_that = song.get(m['model_id'])
                if not gia_that:
                    print(f"  ! {m['sku']}: không đọc được giá sống, bỏ qua"); continue
                if abs(gia_that - m['gia_db']) > 1:
                    print(f"  ! {m['sku']}: giá sống {gia_that:,.0f} khác ETL {m['gia_db']:,.0f} — dùng giá sống")
                sanp = gia_san(m['von'], m['ten'])
                if gia_that >= sanp:
                    print(f"  · {m['sku']}: giá sống đã trên sàn, bỏ qua"); continue
                moi = math.ceil(sanp / 1000) * 1000
                price_list.append({'model_id': m['model_id'], 'original_price': moi})
                cu_map[str(m['model_id'])] = gia_that
                dong.append(f"{m['sku']} {gia_that:,.0f}→{moi:,.0f} "
                            f"(+{(moi-gia_that)/gia_that*100:.1f}%, tồn {m['ton']})")

            if not price_list:
                continue

            body = {'item_id': item_id, 'price_list': price_list}
            cur.execute("""insert into shopee.agent_lenh
                (agent, loai, doi_tuong, mo_ta, ly_do, gia_tri_cu, gia_tri_moi, payload)
                values (%s,%s,%s,%s,%s,%s,%s,%s)""",
                ('b-01-dinh-gia', 'doi_gia', str(item_id),
                 f"Tăng giá {len(price_list)} phân loại đang bán dưới vốn — " + ' · '.join(dong),
                 'Giá hiện tại thấp hơn giá vốn sau phí sàn, nghĩa là mỗi cái bán ra là lỗ. '
                 'Giá mới đặt đúng mức hoà vốn, làm tròn lên tới nghìn.',
                 db.J({'models': cu_map}),
                 db.J({'models': {str(p['model_id']): p['original_price'] for p in price_list}}),
                 db.J(body)))
            n += 1
            print(f"  ✓ listing {item_id}: {len(price_list)} phân loại")
            for d in dong:
                print(f"      {d}")
        cn.commit()
        print(f"\nĐã xếp {n} lệnh chờ duyệt. Chưa gửi gì lên Shopee.")
        print("Xem trước: python3 scripts/shopee/executor.py")

if __name__ == '__main__':
    main()
