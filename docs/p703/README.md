# SEMS · Báo cáo, slide và video P7.03

Bộ này dành cho nhóm duyệt trước buổi trình bày. Các màn hình và phép thử nghiệp vụ được ghi trên máy với dữ liệu mẫu. Phiên bản dùng để tra mã nguồn là [a50a486](https://github.com/Anhlnh/smart-event-management/tree/a50a486d13908192ef5f60beb2afaf728d206517).

| Tài liệu | Bản xem | Bản chỉnh sửa |
| --- | --- | --- |
| Báo cáo 31 trang | [PDF](SEMS-Bao-cao.pdf) | [Word](SEMS-Bao-cao.docx) |
| Trình chiếu 17 trang | [PDF](SEMS-Trinh-chieu.pdf) | [PowerPoint có ghi chú](SEMS-Trinh-chieu.pptx) |
| Video 5 phút 49 giây | [Tải MP4](SEMS-Demo.mp4) | [Lời thuyết minh theo mốc](SEMS-Loi-thuyet-minh.md) · [Phụ đề SRT](SEMS-Demo.vi.srt) |

Báo cáo có bảng kết quả AI ở mục 4.8, phân tích từng tính năng ở mục 4.9–4.12 và liên kết tới mã của 14 màn hình ở phụ lục B. Bản GitHub ghi nhiệm vụ theo phần việc và lược bỏ tên, mã số sinh viên. Nhóm giữ bản có danh sách thành viên riêng để nộp.

## Xem nhanh video

Nếu GitHub không phát trực tiếp, mở tệp MP4 rồi chọn **Download raw file**. Video đã có phụ đề tiếng Việt trong hình và chưa có đường tiếng. Khi trình chiếu chỉ cần bật video, tránh nạp thêm SRT làm trùng chữ.

| Mốc | Thao tác | Điều cần quan sát |
| --- | --- | --- |
| 00:09 | Tạo buổi thực hành và khai báo vé | 40 vé miễn phí, mỗi tài khoản một vé. |
| 00:56 | Xem bốn phương án bìa AI04 | Ảnh có sẵn từ phép đo Tesla T4, mã mô tả p01. |
| 01:08 | Gửi duyệt và công bố | Quản trị viên duyệt trước khi sinh viên có thể tìm thấy sự kiện. |
| 01:25 | Tìm bằng tiếng Việt, đăng ký và mở vé | AI01 nhận điều kiện miễn phí. Vé cá nhân có mã QR. |
| 02:11 | Hỏi trợ lý cách tìm lại vé | AI02 hướng dẫn mở “Vé của tôi”. |
| 02:29 | Dùng cùng ảnh QR hai lần | Lần thứ hai nhận HTTP 409. Bộ đếm vẫn là một. |
| 02:46 | Mở phiên hỏi đáp | Khách hỏi, người khác bình chọn, người dẫn ghim câu rồi đóng phiên. |
| 03:41 | Hỏi thể lệ Hackathon | AI03 dẫn đến trang 1. Đội có 3–5 thành viên và có thể ghép đội giữa các trường. |
| 04:02 | Mở bản ghi HLS | Khách bị giới hạn quyền. Người có vé xem tiếp từ giây 6 và bình luận ở giây 8. |
| 04:47 | Gửi đánh giá và xem thống kê | AI05 gắn nhãn. Bộ lọc của ban tổ chức trả về đúng nhận xét. |
| 05:39 | Xem nhật ký | Quản trị viên thấy trạng thái và thời gian của lượt phân loại. |

Nhóm điều chỉnh mốc thời gian trong dữ liệu thử để chuyển sang giai đoạn sau sự kiện. Video rút ngắn hai đoạn chờ trợ lý. Thời gian đo AI nằm trong báo cáo. Bài thử tranh 50 chỗ dùng loại vé riêng, khác buổi thực hành 40 ghế.

## Căn cứ và giới hạn

- [Kết quả đánh giá AI01–AI04](https://github.com/Anhlnh/smart-event-management/pull/83) và [dữ liệu kiểm thử](../../scripts/evaluation/datasets/README.md). AI02 chọn đúng hàm đầu tiên ở 39/40 câu và đúng cả tham số ở 38/40 câu. Ở câu a11, trợ lý gọi đúng hàm tìm kiếm nhưng ghi Chủ nhật cho ngày 11/01/2027, thực tế là thứ Hai. Tỷ lệ chọn hàm không đo độ chính xác của mọi thông tin trong câu trả lời.
- AI03 đạt 33/35 câu đúng kèm nguồn với cosine và 32/35 với BGE. Mỗi chế độ từ chối đúng 6/6 câu ngoài tài liệu. Video dùng một cấu hình thử khác, mô tả tại mục 4.10.
- [Bộ ảnh B974FB4AAC](../../scripts/evaluation/datasets/AI04-B974FB4AAC.pdf) gồm 80 ảnh từ 20 mô tả theo mẫu. CLIP trung bình 0,3410. Cả 20 lượt hoàn thành trong 20 giây sau khi nạp mô hình. Chưa đủ phiếu để báo điểm của người dùng.
- [Kết quả AI05 và hướng dẫn chạy lại](../P1_11.md). ViSoBERT đạt macro-F1 0,8196 trên UIT-VSFC và 0,6905 trên SEMS. Dịch vụ trả đúng 300/300 nhãn so với lần chạy ngoại tuyến, trong đó 229/300 khớp nhãn chuẩn. Mục tiêu 0,80 trên phản hồi sự kiện vẫn chưa đạt.

## Nhóm cần xác nhận trước khi nộp

Ngày 01/01/2027, lần kiểm tra đầu nhận HTTP 502 từ `/healthz`. Ở lần thử lại, trang trả mã `3e634788` trong khi `main` đang ở `a6a8d197`. Sau khi nhóm chốt bản triển khai, hãy đối chiếu lại với commit mục tiêu tại thời điểm đó.

| Người phối hợp | Việc còn lại | Bằng chứng nên giữ |
| --- | --- | --- |
| Nhóm trưởng | Chốt phiên bản và [kiểm tra triển khai](../DEPLOY.md), gồm thủ tục trên Aiven và dịch vụ AI đang nạp. | Mã phiên bản, kết quả kiểm tra Render và tên mô hình. |
| Nhóm trưởng và P1 | Hoàn tất lượt Colab/ngrok P1.03 được phép trên máy thử. Thống nhất ViSoBERT theo đặc tả hoặc dùng PhoBERT khi có quyền. | Kết quả đã che bí mật, không chia sẻ địa chỉ đường hầm hoặc khóa. |
| P4.10, P5.11 và P5.12 | Gửi nhận xét có nội dung và chỉ có sao, kiểm tra bộ lọc và biểu đồ trên bản nhóm chọn. | Số lượng phản hồi, nhãn và nguồn nhãn cho mỗi trường hợp. |
| Người điều phối và năm người dùng điện thoại | Cùng vào phòng hỏi đáp, hỏi, thích, ghim và thử một lần mất kết nối. | Mốc thời gian và số câu/lượt thích trước và sau khi nối lại. |
| Nhóm đánh giá AI04 | Nhận ít nhất 10 phiếu độc lập cho cùng bộ ảnh. Chấm chủ đề, thẩm mỹ và khả năng dùng làm bìa theo thang 1–5. | Số phiếu hợp lệ và điểm trung bình. Chỉ đưa số liệu tổng hợp vào báo cáo và slide. |
| Cả nhóm | Kiểm thử chéo, xác nhận máy từng thành viên chạy được, thống nhất thuyết minh, phân công thực tế, tỷ lệ đóng góp và chữ ký. | Báo cáo và slide PDF đã cập nhật, liên kết mã nguồn, video cuối và tệp RAR đã thử giải nén. |

Không ghi tên người chấm, thông tin tài khoản, khóa hoặc trọng số mô hình vào thư mục công khai này.
