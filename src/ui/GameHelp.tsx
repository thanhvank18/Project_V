import { useLanguage } from './LanguageContext';
export function GameHelp() {
  const { t } = useLanguage();
  return <div className="help-content">
    <p>{t("Đọc nghĩa tiếng Việt, từ loại và chữ gợi ý, rồi nhập ")}<strong>{t("toàn bộ từ tiếng Anh")}</strong>{t(". Mỗi ký tự đúng trở thành đòn đánh của anh hùng. Đủ năng lượng, kỹ năng riêng tự kích hoạt.")}</p>
    <dl>
      <div><dt>{t("Chọn vị trí")}</dt><dd><kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>{t(" để đi 8 hướng trên mặt đất và ngắt tự áp sát; giữ hai phím để đi chéo. Có thể chạy xuyên qua quái thường để thoát vây, nhưng vẫn trúng đòn của chúng. Boss chặn đường; phải đi vòng quanh.")}</dd></div>
      <div><dt>{t("Tầm đánh")}</dt><dd>{t("Cận chiến có nhiều máu hơn. Gõ chữ đúng để tự chạy tới mục tiêu; chữ chờ chỉ đánh ra khi vào tầm. Bấm hướng để rút lui, thả hướng rồi gõ tiếp để áp sát lại. Anh hùng đánh xa giữ khoảng cách và tấn công ngay khi gõ đúng.")}</dd></div>
      <div><dt>{t("Chọn mục tiêu")}</dt><dd><kbd>Tab</kbd> / <kbd>Shift + Tab</kbd>{t(" để đổi mục tiêu; chữ đúng đầu tiên sẽ khóa mục tiêu. ")}<kbd>Backspace</kbd>{t(" xóa hết để mở khóa. Gõ lại chữ đã tính không gây thêm sát thương hoặc năng lượng.")}</dd></div>
      <div><dt>{t("Nhịp hoàn hảo")}</dt><dd>{t("Hoàn thành từ không sai, không dùng gợi ý để tăng nhịp: thêm điểm và tốc độ di chuyển, tối đa 5 bậc. Một lỗi chỉ làm mất một bậc; tiếp tục gõ chính xác để lấy lại nhịp. Thanh nhịp cạn dần nếu lâu không hoàn thành từ.")}</dd></div>
      <div><dt>{t("Đọc đòn Boss")}</dt><dd>{t("Vùng sáng trên mặt đất báo vị trí đòn đánh sắp tới. Rời khỏi vùng đó trước khi Boss ra đòn. Boss đổi cách đánh qua các giai đoạn; hãy quan sát cả khoảng đất phía trước khi Boss lấy đà lao tới.")}</dd></div>
      <div><dt>{t("Đội hình quái")}</dt><dd>{t("Tank che các quái phía sau cùng hướng. Runner tranh thủ lao tới; quái tầm xa và quái triệu hồi gây áp lực từ phía sau. Đổi phía, mở đội hình rồi chọn mục tiêu quan trọng trước.")}</dd></div>
      <div><dt>{t("Bản đồ tương tác")}</dt><dd>{t("Chọn thùng nổ bằng ")}<kbd>Tab</kbd>{t(", gõ từ trên thùng để kích nổ gần quái. Đứng cạnh cổng, xóa hết chữ rồi nhấn ")}<kbd>Enter</kbd>{t(" để đóng hoặc mở. Đứng yên trong vùng hồi phục để nạp máu; số lượt hồi có giới hạn.")}</dd></div>
      <div><dt>{t("Gõ sai")}</dt><dd>{t("Đòn đánh bị kẹt 0,3 giây trong khi quái vẫn tiến. Mỗi chữ trúng làm quái khựng 0,3 giây; Boss không khựng.")}</dd></div>
      <div><dt>{t("Vật phẩm")}</dt><dd><kbd>1</kbd>{t(" hồi máu · ")}<kbd>2</kbd>{t(" đóng băng · ")}<kbd>3</kbd>{t(" tăng lực · ")}<kbd>4</kbd>{t(" gợi ý. Từ càng khó, cơ hội rơi đồ càng cao; mỗi loại giữ tối đa 5 món.")}</dd></div>
      <div><dt>{t("Tiến độ học")}</dt><dd>{t("Trận mới bắt đầu bậc 1; mỗi 20 từ hoàn thành tăng một bậc, tối đa bậc 10. Mỗi từ chỉ xuất hiện một lần, kể cả qua các trận. Hết kho và dọn sạch đợt cuối là chiến thắng.")}</dd></div>
      <div><dt>{t("Sổ từ")}</dt><dd>{t("Sau trận, xem lại vài từ vừa gặp cùng nghĩa, từ loại và ví dụ có sẵn. Trong sổ Từ đã gặp, bấm loa để nghe tiếng Anh hoặc ngôi sao để lưu yêu thích. Ôn trong sổ không đưa từ trở lại trận.")}</dd></div>
      <div><dt>{t("Chơi cùng bạn")}</dt><dd>{t("Gửi mã phòng 6 số cho bạn bè. Tối đa 4 người, mỗi người chọn một anh hùng khác nhau; chủ phòng bắt đầu trận.")}</dd></div>
      <div><dt>{t("Bản đồ và menu")}</dt><dd>{t("Bản đồ tròn góc phải cho thấy quái (đỏ), thùng nổ, trạm hồi phục và cổng quanh bạn. Đi đến cuối đường để vào Nghĩa trang cổ và đánh thức Boss Pháp sư gọi hồn. ")}<kbd>F1</kbd>{t(" hướng dẫn · ")}<kbd>F2</kbd>{t(" từ đã gặp · ")}<kbd>F3</kbd>{t(" thành tựu.")}</dd></div>
      <div><dt>{t("Cấp độ và thành tựu")}</dt><dd>{t("XP chỉ đến từ việc học: từ mới, ôn đúng hẹn, gõ không sai và hạ Boss bằng từ dài. Cấp độ không tăng sức mạnh chiến đấu.")}</dd></div>
      <div><dt>{t("Tạm dừng")}</dt><dd><kbd>Esc</kbd>{t(" để nghỉ. Chơi một mình sẽ dừng trận; trong phòng trực tuyến chỉ dừng điều khiển của bạn, thế giới vẫn tiếp tục. Chuyển tab cũng dừng điều khiển.")}</dd></div>
    </dl>
    <p className="help-note">{t("Khi máu dưới 30%, cảnh chơi chao nhẹ và tối viền. Bật Giảm chuyển động để tắt rung và chao. Dùng bộ gõ tiếng Anh; bản chơi hiện dành cho máy tính có bàn phím.")}</p>
  </div>;
}
