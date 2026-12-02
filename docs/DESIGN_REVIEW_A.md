# Rà soát thiết kế và cân bằng (lựa chọn A) — 02/12/2026

Rà soát bản chuyển sang góc nhìn 3/4 trên xuống, di chuyển 8 hướng, theo các nguyên tắc của skill game-design: vòng chơi cốt lõi, 5 phút đầu, đường cong độ khó, và phần thưởng không thay thế việc học. Mỗi mục ghi **phát hiện → cách sửa → trạng thái**.

## 1. Vòng chơi cốt lõi

Vòng chơi giữ nguyên: đọc câu đố → chọn mục tiêu → gõ từ → đòn đánh → hạ quái → nhận thưởng. Góc nhìn mới thêm một lớp **vị trí**: né vòng cảnh báo, đi vòng Boss, đứng trong trạm hồi phục, lùi khỏi vòng vây.

| Phát hiện | Sửa | Trạng thái |
|---|---|---|
| Phím lên/xuống trước đây không làm gì; người mới không biết có thể đi theo chiều sâu. | Thông báo đầu trận và trang Hướng dẫn nói rõ ↑↓←→ đi 8 hướng. Thanh menu luôn hiện bốn phím mũi tên. | Đã sửa |
| Nếu di chuyển hai chiều lại thưởng điểm, người chơi sẽ chạy thay vì học. | Không thêm điểm hay XP cho di chuyển. Di chuyển chỉ dùng để sống sót; mọi phần thưởng vẫn đến từ chữ đúng. | Giữ nguyên |
| Boss Tank cũ chỉ cần đi trái/phải. | Boss mới (Pháp sư gọi hồn cổ) đặt vòng phép quanh người chơi. Từ phase 2 có 2–3 vòng ở các hướng khác nhau, buộc dùng cả trục dọc. | Đã thêm (B) |

## 2. Năm phút đầu

| Phút | Người chơi thấy | Rủi ro | Xử lý |
|---|---|---|---|
| 0:00–0:30 | Hai quái mở màn ở hai bên, cùng hàng với người chơi. | Bị vây từ trên/dưới khi chưa biết đi dọc. | Hai quái mở màn vẫn cùng hàng; các đợt sau mới xoay chiều sâu. |
| 0:30–1:30 | Các đợt quái từ nhiều hàng. | Quái gần camera bị dock gõ chữ che mất. | Giảm độ lệch phía gần: +320 → +220 và +220 → +180. Quái có nửa thân trên nằm dưới dock được tính là ngoài màn hình, nên mũi tên chỉ hướng vẫn hiện. |
| 1:30 | Boss Tank (nếu đủ 9 từ dài ở bậc hiện tại). | Không đổi. | Không đổi. |
| Bất kỳ | Bản đồ 7.680 px, đi bộ 160 px/s. | Không biết đi đâu. | Thẻ nhiệm vụ hiện mục tiêu học (lên bậc hoặc hạ Boss) và một dòng "Khám phá: khu tiếp theo →". Minimap tròn hiện quái, thùng nổ, trạm hồi phục và cổng. |

## 3. Đường cong độ khó

- Độ khó **từ vựng** vẫn tăng theo số từ hoàn thành (mỗi 20 từ lên một bậc), không theo thời gian. Không đổi.
- Độ khó **chiến đấu** vẫn giới hạn bằng `MAX_ENEMIES = 6` và `min(6, 4 + từ/20)`. Không đổi, vì góc nhìn mới đã thêm áp lực nhờ quái đến từ nhiều hướng.
- Boss mới là thử thách **tự chọn**: chỉ xuất hiện khi người chơi đi đến Nghĩa trang cổ. Vì người chơi chủ động chọn, Boss này được lấy từ dài ở bậc cao hơn, giống chế độ tập Boss. Boss vẫn cần 9 từ dài chưa gặp, và mỗi trận chỉ thức dậy một lần.
- Sát thương Boss mới: 10 mỗi lần trúng, 14 ở phase 3. Vòng phép bán kính 110, báo trước 1,45 giây (phase 3: 1,15 giây), hồi chiêu 6,5 giây (phase 3: 4,5 giây). Mỗi phase gọi 2 xác sống, vẫn trong giới hạn số quái. Đây là các số **thử nghiệm**.

## 4. Phần thưởng không thay thế việc học (lựa chọn C)

- XP chỉ đến từ: từ mới (+12), ôn đúng hẹn (+8), gặp lại sớm (+3), gõ không sai (+4) và hạ Boss (+20). Từ cần gợi ý được một nửa XP. Điểm số, số quái hạ và thời gian sống **không** cho XP.
- Cấp độ và danh hiệu chỉ để trang trí, không tăng máu hay sát thương.
- Thành tựu khuyến khích hành vi học tốt: ôn đúng hẹn, không dùng gợi ý, thuộc từ (gõ đúng ít nhất 4 lần).

## 5. Đọc được trên màn hình

| Phát hiện | Sửa |
|---|---|
| Nhãn câu đố nằm trên rail cố định, cách xa quái khi quái ở hàng khác. | Nhãn nổi ngay trên đầu quái, tránh chồng lên nhau và tránh che anh hùng. Nếu không còn chỗ thì dịch sang ngang. |
| Quái ngoài màn hình dồn nhãn ở mép trái/phải. | Chỉ giữ nhãn của mục tiêu, Boss và tối đa hai quái ngoài màn hình. |
| Đạo cụ cao (cây, cột đèn) có thể che anh hùng. | Đạo cụ đứng trước anh hùng tự mờ đi. Cột đèn, bồn chứa và cột trụ chỉ đặt sát mép trên/dưới; vài cây trong công viên đứng gần lối đi. |

## Còn mở

- Tốc độ đi bộ 160 px/s trên bản đồ dài: cân nhắc tăng nhẹ hoặc thêm lối tắt sau khi chơi thử.
- Dock gõ chữ chiếm khoảng 25% chiều cao màn hình: cân nhắc dock thu gọn.
- Cân bằng Boss mới với nhóm co-op 3–4 người: mỗi vòng phép hiện chỉ nhắm vào một người chơi.
