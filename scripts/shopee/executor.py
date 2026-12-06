"""Thực thi lệnh đã được duyệt lên Shopee Open API.

Agent KHÔNG gọi file này. Agent chỉ ghi đề xuất vào shopee.agent_lenh với
trang_thai='cho_duyet'. Người duyệt đổi sang 'da_duyet'. File này mới thực thi.

Mặc định là CHẠY KHÔ: in ra đúng thứ sẽ gửi, không gửi gì cả.
Phải truyền --that mới gửi thật.

    python3 scripts/shopee/executor.py                 # chạy khô
    python3 scripts/shopee/executor.py --that          # gửi thật
    python3 scripts/shopee/executor.py --xem           # xem hàng đợi
    python3 scripts/shopee/executor.py --duyet 3 4 5   # duyệt bằng dòng lệnh
    python3 scripts/shopee/executor.py --hoan-tac 3    # khôi phục giá trị cũ
"""
import argparse, json, sys, time, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db
import shopee_client as sc

# ---------------------------------------------------------------- chốt an toàn
# Chỉ những loại lệnh có tên ở đây mới chạy được. Thêm loại mới là việc có ý thức,
# không phải việc agent tự làm được bằng cách ghi một chuỗi lạ vào cột loai.
CHO_PHEP = {
    'doi_ten_sp':     ('/api/v2/product/update_item',  'POST'),
    'doi_thuoc_tinh': ('/api/v2/product/update_item',  'POST'),
    'doi_mo_ta':      ('/api/v2/product/update_item',  'POST'),
    'go_ban':         ('/api/v2/product/unlist_item',  'POST'),
    'doi_gia':        ('/api/v2/product/update_price', 'POST'),
    'doi_ton':        ('/api/v2/product/update_stock', 'POST'),
    'sua_ads':        ('/api/v2/ads/edit_manual_product_ads', 'POST'),
    # Chương trình giảm giá: hai bước, executor tự nối. Payload gồm cả hai phần.
    'tao_giam_gia':   ('/api/v2/discount/add_discount', 'POST'),
}
TRAN_DOI_GIA_PCT   = 20      # một lệnh không được đổi giá quá 20%
TRAN_GIAM_GIA_PCT  = 85      # chương trình giảm giá không được giảm quá 85%
                             # (nâng từ 80% ngày 04/12: giá niêm yết của shop đang gấp ~2,85 lần
                             #  giá bán thật, nên mức giảm so niêm yết tự nhiên rất sâu. 85% vẫn
                             #  chặn được lỗi dữ liệu kiểu giảm 99%.)
TOI_DA_NGAY_GIAM   = 60      # một đợt giảm giá không kéo dài quá 60 ngày
TRAN_NGAN_SACH_ADS = 500_000 # ngân sách ads/ngày tối đa một lệnh đặt được
TOI_DA_MOI_LUOT    = 20      # số lệnh tối đa chạy trong một lượt

def ghi_log(cur, lenh_id, viec, chi_tiet=None):
    cur.execute("insert into shopee.agent_lenh_log (lenh_id, viec, chi_tiet) values (%s,%s,%s)",
                (lenh_id, viec, db.J(chi_tiet or {})))

def kiem_chot(l):
    """Trả về None nếu lệnh hợp lệ, hoặc chuỗi lý do từ chối."""
    if l['loai'] not in CHO_PHEP:
        return f"loại lệnh '{l['loai']}' không nằm trong danh sách cho phép"
    p = l['payload'] or {}
    if not isinstance(p, dict) or not p:
        return "payload rỗng"

    if l['loai'] == 'doi_gia':
        # gia_tri_cu dạng {'models': {'<model_id>': giá_cũ}} — một lệnh đổi được
        # nhiều phân loại, mỗi phân loại một giá nên phải so theo từng model.
        cu_map = (l.get('gia_tri_cu') or {}).get('models') or {}
        pl = p.get('price_list') or []
        if not pl:
            return "price_list rỗng"
        for it in pl:
            moi, mid = it.get('original_price'), str(it.get('model_id'))
            if not moi or moi <= 0:
                return "giá mới không hợp lệ"
            cu = cu_map.get(mid)
            if not cu:
                return f"thiếu giá cũ của model {mid} — không kiểm được mức thay đổi"
            if abs(moi - cu) / cu * 100 > TRAN_DOI_GIA_PCT:
                return f"model {mid}: đổi giá {abs(moi-cu)/cu*100:.1f}% vượt trần {TRAN_DOI_GIA_PCT}%"

    if l['loai'] == 'sua_ads':
        ns = p.get('budget')
        if ns is not None and ns > TRAN_NGAN_SACH_ADS:
            return f"ngân sách {ns:,} vượt trần {TRAN_NGAN_SACH_ADS:,}"

    if l['loai'] == 'tao_giam_gia':
        ct, items = p.get('chuong_trinh') or {}, p.get('item_list') or []
        if not ct.get('discount_name') or not ct.get('start_time') or not ct.get('end_time'):
            return "thiếu tên hoặc thời gian của đợt giảm giá"
        if ct['end_time'] <= ct['start_time']:
            return "thời gian kết thúc không sau thời gian bắt đầu"
        if (ct['end_time'] - ct['start_time']) > TOI_DA_NGAY_GIAM * 86400:
            return f"đợt giảm dài quá {TOI_DA_NGAY_GIAM} ngày"
        if not items:
            return "không có sản phẩm nào trong đợt giảm giá"
        goc = (l.get('gia_tri_cu') or {}).get('models') or {}
        san = (l.get('gia_tri_cu') or {}).get('san') or {}
        for it in items:
            for m in it.get('model_list') or []:
                mid, gia = str(m.get('model_id')), m.get('model_promotion_price')
                if not gia or gia <= 0:
                    return f"model {mid}: giá khuyến mãi không hợp lệ"
                cu = goc.get(mid)
                if not cu:
                    return f"thiếu giá gốc của model {mid} — không kiểm được mức giảm"
                if (cu - gia) / cu * 100 > TRAN_GIAM_GIA_PCT:
                    return f"model {mid}: giảm {(cu-gia)/cu*100:.0f}% vượt trần {TRAN_GIAM_GIA_PCT}%"
                # chốt quan trọng nhất: không bao giờ bán dưới giá vốn sau phí
                sn = san.get(mid)
                if sn and gia < sn:
                    return f"model {mid}: giá KM {gia:,.0f} THẤP HƠN sàn hoà vốn {sn:,.0f}"

    if l['loai'] == 'go_ban':
        il = p.get('item_list') or []
        if not il:
            return "không có listing nào để gỡ"
        if len(il) > 10:
            return f"gỡ {len(il)} listing một lúc là quá nhiều, tách nhỏ ra"
        for it in il:
            if not it.get('item_id') or not isinstance(it.get('unlist'), bool):
                return "mỗi dòng phải có item_id và unlist true/false"

    if l['loai'] in ('doi_ten_sp', 'doi_thuoc_tinh', 'doi_mo_ta'):
        if not p.get('item_id'):
            return "thiếu item_id"
    return None

def chup_gia_tri_hien_tai(l):
    """Đọc lại giá trị ĐANG CÓ trên Shopee ngay trước khi ghi.

    Không tin gia_tri_cu lưu lúc soạn lệnh: giữa lúc soạn và lúc duyệt có thể
    đã có người sửa tay. Đây là bản để hoàn tác.
    """
    p = l['payload'] or {}
    if l['loai'] == 'go_ban':
        ids = [str(x['item_id']) for x in p.get('item_list') or []]
        r = sc.call_ok('/api/v2/product/get_item_base_info', 'GET',
                       params={'item_id_list': ','.join(ids)})
        return {'item_status': {str(i.get('item_id')): i.get('item_status')
                                for i in (r.get('response') or {}).get('item_list') or []}}
    iid = p.get('item_id')
    if not iid:
        return None      # lệnh giảm giá không sửa listing nên không cần bản chụp
    r = sc.call_ok('/api/v2/product/get_item_base_info', 'GET',
                   params={'item_id_list': iid, 'need_complaint_policy': 'false',
                           'need_tax_info': 'false'})
    lst = (r.get('response') or {}).get('item_list') or []
    if not lst:
        return None
    it = lst[0]
    return {'item_id': iid, 'item_name': it.get('item_name'),
            'attribute_list': it.get('attribute_list'),
            'description_info': it.get('description_info'),
            'description_type': it.get('description_type'),
            'item_status': it.get('item_status')}

def chay_mot_lenh(cur, l, that):
    path, method = CHO_PHEP[l['loai']]
    loi = kiem_chot(l)
    if loi:
        print(f"  ✗ BỎ QUA #{l['id']}: {loi}")
        if that:
            cur.execute("update shopee.agent_lenh set trang_thai='loi', loi=%s where id=%s", (loi, l['id']))
            ghi_log(cur, l['id'], 'tu_choi_chot_an_toan', {'ly_do': loi})
        return False

    print(f"  → #{l['id']} [{l['loai']}] {l['mo_ta']}")
    if l['loai'] == 'tao_giam_gia':
        ct = l['payload']['chuong_trinh']; items = l['payload']['item_list']
        nm = sum(len(i['model_list']) for i in items)
        print(f"    bước 1: POST {path}")
        print(f"            {json.dumps(ct, ensure_ascii=False)}")
        print(f"    bước 2: POST /api/v2/discount/add_discount_item")
        print(f"            {len(items)} listing, {nm} phân loại")
        for i in items[:2]:
            print(f"            item {i['item_id']}: " +
                  ', '.join(f"{m['model_id']}→{m['model_promotion_price']:,}" for m in i['model_list'][:3]) +
                  ('…' if len(i['model_list']) > 3 else ''))
        if len(items) > 2:
            print(f"            … và {len(items)-2} listing nữa")
    else:
        print(f"    {method} {path}")
        print(f"    body: {json.dumps(l['payload'], ensure_ascii=False)[:400]}")

    if not that:
        print("    (chạy khô — không gửi)")
        return True

    truoc = None
    try:
        truoc = chup_gia_tri_hien_tai(l)
    except Exception as e:
        print(f"    ! không chụp được giá trị hiện tại: {e}")

    cur.execute("update shopee.agent_lenh set trang_thai='dang_chay', chay_luc=now(), gia_tri_cu=%s "
                "where id=%s", (db.J(truoc), l['id']))
    ghi_log(cur, l['id'], 'chup_truoc_khi_ghi', truoc or {})
    cur.connection.commit()

    try:
        if l['loai'] == 'tao_giam_gia':
            # bước 1: tạo đợt giảm giá, lấy discount_id
            r1 = sc.call_ok(path, method, body=l['payload']['chuong_trinh'])
            did = (r1.get('response') or {}).get('discount_id')
            if not did:
                raise RuntimeError(f"không nhận được discount_id: {r1}")
            ghi_log(cur, l['id'], 'tao_dot_giam_gia', {'discount_id': did})
            print(f"    · đã tạo đợt giảm giá #{did}, đang thêm sản phẩm…")
            # bước 2: thêm sản phẩm vào đợt
            r2 = sc.call_ok('/api/v2/discount/add_discount_item', 'POST',
                            body={'discount_id': did, 'item_list': l['payload']['item_list']})
            el = (r2.get('response') or {}).get('error_list') or []
            if el:
                print(f"    ! {len(el)} sản phẩm bị từ chối: {str(el)[:200]}")
            r = {'discount_id': did, 'buoc1': r1.get('response'), 'buoc2': r2.get('response')}
        else:
            r = sc.call_ok(path, method, body=l['payload'])
            fl = (r.get('response') or {}).get('failure_list') or []
            if fl:
                print(f"    ! {len(fl)} listing không gỡ được: {str(fl)[:250]}")
        cur.execute("update shopee.agent_lenh set trang_thai='xong', ket_qua=%s where id=%s",
                    (db.J(r), l['id']))
        ghi_log(cur, l['id'], 'ghi_thanh_cong', {'response': str(r)[:800]})
        print("    ✓ xong")
        return True
    except Exception as e:
        cur.execute("update shopee.agent_lenh set trang_thai='loi', loi=%s where id=%s", (str(e)[:500], l['id']))
        ghi_log(cur, l['id'], 'ghi_that_bai', {'loi': str(e)[:800]})
        print(f"    ✗ lỗi: {e}")
        return False
    finally:
        cur.connection.commit()

def hoan_tac(cur, lenh_id):
    cur.execute("select id, loai, gia_tri_cu, mo_ta from shopee.agent_lenh where id=%s", (lenh_id,))
    r = cur.fetchone()
    if not r:
        print(f"không thấy lệnh #{lenh_id}"); return
    _, loai, cu, mo_ta = r
    if not cu or not cu.get('item_id'):
        print(f"lệnh #{lenh_id} không có bản chụp giá trị cũ, không hoàn tác được"); return
    body = {'item_id': cu['item_id']}
    for k in ('item_name', 'attribute_list', 'description_info', 'description_type'):
        if cu.get(k) is not None:
            body[k] = cu[k]
    print(f"hoàn tác #{lenh_id}: {mo_ta}")
    print(f"  body: {json.dumps(body, ensure_ascii=False)[:400]}")
    r2 = sc.call_ok('/api/v2/product/update_item', 'POST', body=body)
    cur.execute("update shopee.agent_lenh set trang_thai='da_hoan_tac' where id=%s", (lenh_id,))
    ghi_log(cur, lenh_id, 'hoan_tac', {'response': str(r2)[:500]})
    cur.connection.commit()
    print("  ✓ đã khôi phục giá trị cũ")

COT = "id, agent, loai, doi_tuong, mo_ta, ly_do, gia_tri_cu, gia_tri_moi, payload, trang_thai"

def lay(cur, trang_thai):
    cur.execute(f"select {COT} from shopee.agent_lenh "
                "where trang_thai=%s and han_duyet > now() order by id", (trang_thai,))
    ks = [c.strip() for c in COT.split(',')]
    return [dict(zip(ks, r)) for r in cur.fetchall()]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--that', action='store_true', help='gửi thật, không phải chạy khô')
    ap.add_argument('--xem', action='store_true', help='chỉ xem hàng đợi')
    ap.add_argument('--duyet', nargs='+', type=int, help='duyệt các lệnh theo id')
    ap.add_argument('--hoan-tac', type=int, help='khôi phục giá trị cũ của một lệnh')
    a = ap.parse_args()

    with db.connect() as cn, cn.cursor() as cur:
        cur.execute("update shopee.agent_lenh set trang_thai='het_han' "
                    "where trang_thai='cho_duyet' and han_duyet <= now()")
        cn.commit()

        if a.xem:
            for st in ('cho_duyet', 'da_duyet', 'xong', 'loi'):
                rows = lay(cur, st)
                print(f"\n=== {st} ({len(rows)}) ===")
                for l in rows:
                    print(f"  #{l['id']:>4} [{l['loai']:<14}] {l['agent']:<12} {l['mo_ta'][:72]}")
            return

        if a.duyet:
            cur.execute("update shopee.agent_lenh set trang_thai='da_duyet', duyet_luc=now(), "
                        "duyet_boi=%s where id = any(%s) and trang_thai='cho_duyet'",
                        (os.environ.get('USER', 'dong-lenh'), a.duyet))
            cn.commit()
            print(f"đã duyệt {cur.rowcount} lệnh")
            if not a.that:
                return      # duyệt xong thì chạy luôn nếu có --that, không thì dừng

        if a.hoan_tac:
            sc.ensure_token(); hoan_tac(cur, a.hoan_tac); return

        # Chạy thật: chỉ lệnh đã duyệt. Chạy khô: xem được cả lệnh chưa duyệt,
        # để người duyệt nhìn đúng thứ sẽ gửi TRƯỚC khi bấm duyệt.
        rows = lay(cur, 'da_duyet')
        if not a.that:
            rows = rows + lay(cur, 'cho_duyet')
        rows = rows[:TOI_DA_MOI_LUOT]
        if not rows:
            print("Không có lệnh nào đang chờ chạy.")
            return
        print(f"{'CHẠY THẬT' if a.that else 'CHẠY KHÔ'} — {len(rows)} lệnh\n")
        if a.that:
            sc.ensure_token()
        ok = sum(1 for l in rows if chay_mot_lenh(cur, l, a.that))
        print(f"\nXong: {ok}/{len(rows)} lệnh.")
        if not a.that:
            print("Đây là chạy khô. Thêm --that để gửi thật.")

if __name__ == '__main__':
    main()
