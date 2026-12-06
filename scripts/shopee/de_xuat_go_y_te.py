"""Soạn lệnh gỡ câu quảng cáo tác dụng điều trị khỏi 4 listing gối.

Chạy file này KHÔNG ghi gì lên Shopee. Nó chỉ xếp lệnh vào shopee.agent_lenh ở
trạng thái 'cho_duyet'. Người duyệt rồi executor.py mới gửi.

    python3 scripts/shopee/de_xuat_go_y_te.py

Nguyên tắc khi sửa chữ:
  - Bỏ mọi khẳng định chữa / điều trị / chuẩn y học / chống bệnh.
  - GIỮ từ khoá tìm kiếm thật: "gối công thái học", "memory foam", "cổ vai gáy",
    "ngáy ngủ" — đây là từ khách gõ, bỏ đi là mất lượt hiển thị.
  - Thay khẳng định chữa bệnh bằng mô tả cảm giác và công năng: nâng đỡ, ôm sát,
    hạn chế mỏi. Nói cái gối làm gì, không nói nó chữa gì.
"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db

# ---- thay chữ trong phần mô tả, áp cho mọi listing -------------------------
THAY_MO_TA = [
    # khẳng định chữa bệnh -> công năng
    ("CHỐNG RỐI LOẠN TIỀN ĐÌNH, NGỦ NGON HƠN MỖI NGÀY", "ÔM SÁT CỔ VAI GÁY, NGỦ NGON HƠN MỖI NGÀY"),
    ("Rối loạn tiền đình hay chóng mặt khi thức dậy thường bắt nguồn từ việc sử dụng gối không ổn định cho phần đầu",
     "Ngủ dậy thấy mỏi cổ hay nặng đầu thường bắt nguồn từ việc dùng gối không nâng đỡ ổn định phần đầu"),
    ("Chống rối loạn tiền đình, giảm chóng mặt khi thức dậy.",
     "Ôm sát đều phần đầu và cổ, hạn chế mỏi khi thức dậy."),
    ("giúp thư giãn, giảm triệu chứng rối loạn tiền đình và chóng mặt khi thức dậy",
     "giúp thư giãn phần cổ vai gáy khi ngủ"),
    ("- Hỗ trợ điều trị cho người bị rối loạn tiền đình, đau mỏi cổ vai gáy",
     "- Phù hợp với người hay mỏi cổ vai gáy do ngồi lâu hoặc nằm sai tư thế"),
    ("Hỗ trợ điều trị cho người bị rối loạn tiền đình, đau mỏi cổ vai gáy",
     "Phù hợp với người hay mỏi cổ vai gáy do ngồi lâu hoặc nằm sai tư thế"),
    ("- Dùng để điều trị\n", ""),
    ("- Dùng để điều trị", ""),
    ("- Phù hợp với người mất ngủ, đau cổ vai gáy, đau cột sống, phụ nữ có thai",
     "- Phù hợp với người thường xuyên ngồi lâu, hay mỏi cổ vai gáy"),
    ("được thiết kế chuẩn y học với", "được thiết kế theo công thái học với"),
    ("Thiết kế công thái học chuẩn y học, nâng đỡ cổ vai hiệu quả.",
     "Thiết kế công thái học, nâng đỡ cổ vai hiệu quả."),
    ("chuẩn y học", "theo công thái học"),
    # từ khoá cuối mô tả
    ("gối chống đau cổ vai gáy", "gối nâng đỡ cổ vai gáy"),
    ("Chống Đau Cổ Vai Gáy", "Nâng Đỡ Cổ Vai Gáy"),
    ("CHỐNG ĐAU CỔ VAI GÁY", "NÂNG ĐỠ CỔ VAI GÁY"),
    # khách đã phản ánh gối bí -> bỏ khẳng định vượt trội
    ("Thoáng khí vượt trội nhờ cấu trúc rãnh thông gió", "Có rãnh thông gió dọc thân gối"),
    ("Thoáng khí vượt trội", "Có rãnh thông gió"),
]

# ---- tên sản phẩm: cũ -> mới ----------------------------------------------
TEN_MOI = {
 27781026451: ("Gối Công Thái Học TUFT & NEEDLE, Memory Foam Tỷ Trọng Cao, "
               "Nâng Đỡ Cổ Vai Gáy, Hạn Chế Ngáy Ngủ"),
 41271371866: ("Gối Công Thái Học POWER X Ergo | Gel Memory Foam + Laser CNC | "
                "Hạn Chế Ngáy Ngủ, Nâng Đỡ Cổ Vai Gáy | 40x60cm"),
 44071363621: ("Gối Công Thái Học POWER X MATRIX | Baby Foam ôm sát đa điểm | "
                "Nâng đỡ cổ vai gáy, giảm mỏi khi thức dậy"),
 51150088478: ("Gối Cao Cấp Hightech POWER X Matrix Baby Foam – Ôm Sát Đa Điểm, "
                "Nâng Đỡ Cổ Vai Gáy, Ngủ Ngon Hơn"),
}
# thuộc tính Shopee phải gỡ: (item_id, attribute_id, giá trị cần bỏ)
GO_THUOC_TINH = [(44071363621, 100807, 'Chống rối loạn tiền đình')]
CAM = ['tiền đình', 'điều trị', 'chuẩn y học', 'y khoa', 'chống đau', 'chống rối loạn']

def sua_text(t):
    for cu, moi in THAY_MO_TA:
        t = t.replace(cu, moi)
    return t

def chuan_hoa_khoi(f):
    """Chỉ giữ đúng trường mà update_item nhận.

    get_item_base_info trả về thừa (image_url, ...). Gửi nguyên si thì Shopee
    từ chối hoặc bỏ qua im lặng — cả hai đều tệ.
    """
    g = {'field_type': f.get('field_type')}
    if f.get('text') is not None:
        g['text'] = f['text']
    if f.get('image_info'):
        g['image_info'] = {'image_id': f['image_info'].get('image_id')}
    return g

def chuan_hoa_thuoc_tinh(a, vl):
    """update_item chỉ nhận attribute_id + attribute_value_list."""
    out = []
    for v in vl:
        g = {'value_id': v.get('value_id', 0)}
        if v.get('original_value_name') is not None:
            g['original_value_name'] = v['original_value_name']
        if v.get('value_unit'):
            g['value_unit'] = v['value_unit']
        out.append(g)
    return {'attribute_id': a.get('attribute_id'), 'attribute_value_list': out}

def main():
    with db.connect() as cn, cn.cursor() as cur:
        cur.execute("""select item_id, payload->>'item_name',
                 payload->'attribute_list', payload->'description_info', payload->>'description_type'
             from shopee.raw_item where item_id = any(%s) order by item_id""",
            (list(TEN_MOI.keys()),))
        rows = cur.fetchall()
        n = 0
        for item_id, ten_cu, attrs, dinfo, dtype in rows:
            ten_moi = TEN_MOI[item_id]

            # --- mô tả ---
            fl = ((dinfo or {}).get('extended_description') or {}).get('field_list') or []
            fl_moi, doi_mo_ta = [], False
            for f in fl:
                g = dict(f)
                if g.get('text'):
                    t2 = sua_text(g['text'])
                    if t2 != g['text']:
                        doi_mo_ta = True
                    g['text'] = t2
                fl_moi.append(chuan_hoa_khoi(g))

            # --- thuộc tính ---
            attrs_moi, doi_attr = [], False
            for a in (attrs or []):
                a2 = dict(a)
                vl = []
                for v in (a.get('attribute_value_list') or []):
                    nm = (v.get('original_value_name') or '')
                    if any((it_id == item_id and a.get('attribute_id') == aid and bad.lower() in nm.lower())
                           for it_id, aid, bad in GO_THUOC_TINH):
                        doi_attr = True
                        continue
                    vl.append(v)
                attrs_moi.append(chuan_hoa_thuoc_tinh(a, vl))

            body = {'item_id': item_id, 'item_name': ten_moi}
            if doi_mo_ta:
                body['description_type'] = dtype or 'extended'
                body['description_info'] = {'extended_description': {'field_list': fl_moi}}
            if doi_attr:
                body['attribute_list'] = attrs_moi

            # kiểm lại: payload mới không được còn chữ cấm nào
            con = [c for c in CAM if c in json.dumps(body, ensure_ascii=False).lower()]
            if con:
                print(f"  ! item {item_id} payload mới VẪN CÒN: {con} — bỏ qua, phải sửa tay")
                continue

            phan = []
            if ten_cu != ten_moi: phan.append('tên')
            if doi_attr: phan.append('thuộc tính')
            if doi_mo_ta: phan.append('mô tả')
            cur.execute("""insert into shopee.agent_lenh
                (agent, loai, doi_tuong, mo_ta, ly_do, gia_tri_cu, gia_tri_moi, payload)
                values (%s,%s,%s,%s,%s,%s,%s,%s)""",
                ('a-02-listing', 'doi_ten_sp', str(item_id),
                 f"Gỡ câu quảng cáo y tế khỏi {' + '.join(phan)} — {ten_moi[:46]}…",
                 'Gối không phải thiết bị y tế. Khẳng định điều trị bệnh vi phạm chính sách nội dung '
                 'Shopee và quy định quảng cáo. Nằm cả trong tên và thuộc tính nên sàn quét tự động thấy.',
                 db.J({'item_name': ten_cu, 'attribute_list': attrs, 'description_info': dinfo}),
                 db.J({'item_name': ten_moi, 'so_khoi_mo_ta_sua': sum(
                        1 for a_, b_ in zip(fl, fl_moi) if a_.get('text') != b_.get('text'))}),
                 db.J(body)))
            n += 1
            print(f"  ✓ #{item_id}  sửa: {', '.join(phan)}")
            print(f"      cũ : {ten_cu}")
            print(f"      mới: {ten_moi}")
        cn.commit()
        print(f"\nĐã xếp {n} lệnh vào hàng chờ duyệt. Chưa gửi gì lên Shopee.")
        print("Xem:   python3 scripts/shopee/executor.py --xem")
        print("Duyệt: python3 scripts/shopee/executor.py --duyet <id...>")

if __name__ == '__main__':
    main()
