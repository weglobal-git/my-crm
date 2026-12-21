import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractClipboardAttachableFiles } from "./gmail-attachment-client";

function mockClipboard(params: {
  items: Array<{ kind: string; file?: File | null }>;
  plainText?: string;
}): DataTransfer {
  return {
    items: params.items.map((item) => ({
      kind: item.kind,
      getAsFile: () => item.file ?? null,
    })),
    getData: (type: string) => (type === "text/plain" ? params.plainText ?? "" : ""),
  } as unknown as DataTransfer;
}

describe("extractClipboardAttachableFiles", () => {
  it("attaches pasted screenshots with empty text/plain", () => {
    const img = new File(["png"], "image.png", { type: "image/png" });
    const res = extractClipboardAttachableFiles(
      mockClipboard({ items: [{ kind: "file", file: img }], plainText: "" })
    );
    assert.equal(res.length, 1);
    assert.equal(res[0].name, "image.png");
  });

  it("attaches Finder-copied image files whose text/plain equals the filename", () => {
    const img = new File(["jpg"], "jar-sample.jpg", { type: "image/jpeg" });
    const res = extractClipboardAttachableFiles(
      mockClipboard({
        items: [{ kind: "file", file: img }],
        plainText: "jar-sample.jpg",
      })
    );
    assert.equal(res.length, 1);
    assert.equal(res[0].name, "jar-sample.jpg");
  });

  it("attaches non-image Finder files (PDF) even when plainText is present", () => {
    const pdf = new File(["%PDF"], "Quotation-2026.pdf", { type: "application/pdf" });
    const res = extractClipboardAttachableFiles(
      mockClipboard({
        items: [{ kind: "file", file: pdf }],
        plainText: "Quotation-2026.pdf",
      })
    );
    assert.equal(res.length, 1);
    assert.equal(res[0].name, "Quotation-2026.pdf");
  });

  it("does NOT hijack Excel/Sheets text+image clipboard copies so text pastes normally", () => {
    const syntheticPng = new File(["png"], "image.png", { type: "image/png" });
    const res = extractClipboardAttachableFiles(
      mockClipboard({
        items: [
          { kind: "string", file: null },
          { kind: "file", file: syntheticPng },
        ],
        plainText: "SKU-001\t50,000 pcs\tTHB 55",
      })
    );
    assert.equal(res.length, 0);
  });
});
