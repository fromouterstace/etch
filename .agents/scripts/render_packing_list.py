from pathlib import Path
import fitz

source = Path("attached_assets/TH0236-25_PCK_1796950008153.pdf")
output = Path(".agents/outputs")
output.mkdir(parents=True, exist_ok=True)

document = fitz.open(source)
print(f"pages={document.page_count}")
for number, page in enumerate(document, start=1):
    print(f"page {number} text:\n{page.get_text()}")
    pixmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
    pixmap.save(output / f"packing-list-current-{number}.png")
