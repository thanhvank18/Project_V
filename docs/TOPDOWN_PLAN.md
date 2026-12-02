# Kế hoạch chuyển góc nhìn 3/4 từ trên xuống (nhánh `topdown-360`)

Yêu cầu của Van (02/12/2026): chuyển game sang góc nhìn từ trên xuống, di chuyển 360°, camera nghiêng kiểu 3/4 (tham khảo cách nhìn của Don't Starve Together, chỉ lấy góc camera), HUD theo ảnh mẫu; sau đó làm C (XP/thành tựu), B (Boss + khu mới), A (rà soát thiết kế và cân bằng).

## Mô hình thế giới
- Mặt đất 2D: `x ∈ [0, WORLD_WIDTH=6400]`, `y ∈ [0, WORLD_DEPTH=1400]` (y là chiều sâu, lớn hơn = gần camera hơn).
- Màn hình: `screenY = HORIZON + y * DEPTH_SCALE (0.6)`; nhân vật/quái/vật thể là sprite đứng thẳng, gốc ở chân, `depth` theo y (vật gần camera vẽ đè), có bóng tròn dưới chân.
- Camera bám người chơi theo cả x và y, chặn ở biên.

## Engine (TypeScript thuần, nguồn trạng thái duy nhất)
- Thêm `y` cho người chơi, quái, vật thể, người chơi co-op, sự kiện (`y`, `targetY`, `sourceY`, lane).
- Di chuyển: `setMovement(dx, dy)` với dx, dy ∈ {-1,0,1}; vector được chuẩn hóa nên đi chéo không nhanh hơn.
- Khoảng cách 2D cho tầm đánh, chạm, vùng hồi máu, thùng nổ, đòn đập đất (hình tròn), đường lao Boss (đoạn thẳng có bán kính).
- Quái tiến thẳng về người chơi theo vector 2D; sinh ngoài khung nhìn ở hai bên với độ lệch chiều sâu xác định (không dùng RNG để giữ test ổn định).
- Lá chắn Tank/giáp: che mục tiêu ở xa hơn trong hình nón ±35° tính từ người chơi (thay cho "cùng phía trái/phải").
- Cổng là hàng rào chắn ngang toàn bộ chiều sâu tại tọa độ x (giữ luật cũ).
- `side` vẫn là hướng trái/phải để lật sprite.

## Hiển thị
- Nền: mặt đường/khu vực vẽ dạng mặt phẳng nhìn nghiêng, đạo cụ (cây, đèn, xe, thùng) là sprite đứng sắp theo y.
- HUD (React + Phaser): tim trên trái; minimap tròn + giờ + tên khu trên phải; bảng mục tiêu dưới minimap; cụm vật phẩm/kỹ năng hình thoi dưới phải; thanh menu dưới trái (phím không phải chữ); ô gõ giữ ở giữa dưới.
- Hiệu ứng: dấu chân/bụi, hạt môi trường theo khu.

## Co-op
- Lệnh `move` gửi thêm `vertical`; snapshot có `y`.

## Kiểm thử
- Giữ toàn bộ test hiện có (cập nhật test có giả định 1D), thêm test: chuẩn hóa đường chéo, biên, Boss chặn, đi xuyên quái thường, sinh quái, nón lá chắn.
