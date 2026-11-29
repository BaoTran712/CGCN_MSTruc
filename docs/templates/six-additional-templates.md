# Sáu mẫu bổ sung trên form hiện có

Danh mục hiển thị bốn lựa chọn: trong trường (1a/2a), ngoài trường không lợi nhuận (1b/2b), dịch vụ khoa học công nghệ (1c/2c), bệnh viện trường (1d/2d). Mỗi lựa chọn gộp tờ trình và kế hoạch trong cùng một thẻ, mở form ba bước hiện có. Tìm kiếm bằng mã của một trong hai file vẫn hiển thị cả cặp. Mỗi cặp sử dụng nguyên bộ `fields`, `sections`, mặc định và kiểm tra dữ liệu của 1a/2a.

Các tên lưu trữ `form_data_1a`, `form_data_2a`, `status_1a`, `status_2a` và API nộp lại vẫn giữ nguyên, tương ứng tờ trình và kế hoạch của cặp được chọn. Mã mẫu thực tế được giữ khi mở lại, nộp lại, duyệt và xuất văn bản.

Sáu file đã gắn biến nằm trong `server/templates/mau_[1|2][b|c|d]_chuan.docx`; bản tương ứng trong `public/templates` phục vụ xuất Word trên trình duyệt. Các file dựa trên tài liệu người dùng cung cấp, giữ các khối chữ ký và nội dung riêng. Cặp 1b/2b dùng khổ giấy và lề của hai bản định dạng tham chiếu. Body dùng Times New Roman 13 pt; cỡ chữ bảng theo mẫu tham chiếu.

PDF của sáu mẫu mới được chuyển trực tiếp từ Word đã điền dữ liệu. Windows mặc định dùng Microsoft Word đã cài; Linux dùng LibreOffice (`OFFICE_CONVERTER=libreoffice`, có thể đặt `LIBREOFFICE_BIN`). Dockerfile đã cài LibreOffice Writer. Luồng xuất 1a/2a giữ cách xử lý hiện có.

Form không thêm trường riêng. Các mục chỉ có trong tài liệu nguồn như thời gian nghiệm thu, tiến độ thực hiện dịch vụ, hội đồng nghiệm thu và thông tin thông qua hội đồng bệnh viện được giữ trống khi chưa có dữ liệu. Không lấy dữ liệu hội thảo để điền thay hội đồng nghiệm thu. Có thể bổ sung trực tiếp vào Word xuất ra.

`npm run db:migrate` sao lưu trước khi bổ sung sáu dòng danh mục; chạy lại không nhân đôi và không sửa các dòng cũ. SQL khởi tạo mới cũng chứa đủ tám mẫu. `npm test` kiểm tra nhận diện cặp, giữ nguyên cấu hình form, gắn dữ liệu Word và điều kiện hội thảo; `npm run lint` và `npm run build` kiểm tra ứng dụng.
