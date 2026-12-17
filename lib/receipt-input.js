"use client";
import { useState } from "react";

const LIMIT = 2 * 1024 * 1024;

// A file picker for receipts. Phone photos are usually over the 2 MB limit, so they are shrunk before upload.
export default function ReceiptInput(props) {
  const [note, setNote] = useState("");

  async function pick(event) {
    const input = event.target;
    const file = input.files[0];
    setNote("");
    input.setCustomValidity("");
    if (!file) return;
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 1_000_000) {
      input.setCustomValidity("Still preparing the photo");
      try {
        const image = await createImageBitmap(file);
        const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const context = canvas.getContext("2d");
        context.fillStyle = "#fff"; // JPEG has no transparency
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const small = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.82));
        if (small && small.size < file.size) {
          const list = new DataTransfer();
          list.items.add(new File([small], `${file.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" }));
          input.files = list.files;
          setNote(`Photo shrunk to ${Math.ceil(small.size / 1024)} KB`);
        }
      } catch {
        // keep the original; the size check below still applies
      }
      input.setCustomValidity("");
    }
    if (input.files[0].size > LIMIT) {
      input.setCustomValidity("Files can be up to 2 MB.");
      setNote("Too big: files can be up to 2 MB. For a large PDF, upload a screenshot of it instead.");
    }
  }

  return (
    <>
      <input type="file" name="file" accept=".pdf,image/*" onChange={pick} {...props} />
      {note && <small role="status">{note}</small>}
    </>
  );
}
