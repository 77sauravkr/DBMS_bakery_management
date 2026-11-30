document.querySelectorAll("input[data-product]").forEach((input) => {
  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    const notice = document.getElementById("uploadNotice");
    if (file.size > 500 * 1024) {
      notice.textContent = "That picture is over 500 KB. Please choose a smaller one.";
      return;
    }
    notice.textContent = "Uploading...";
    try {
      const response = await fetch(`/admin/products/${input.dataset.product}/image`, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      notice.textContent = response.ok ? "Photo updated." : "Upload failed. Use a JPG, PNG or WebP under 500 KB.";
    } catch {
      notice.textContent = "Upload failed. Please try again.";
    }
  });
});
