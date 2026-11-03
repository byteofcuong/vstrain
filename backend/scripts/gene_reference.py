"""Sinh reference của một gen cho từng serotype dengue, bằng chính script của workflow upstream (Phase 54).

Workflow `nextstrain/dengue` dựng cây gen E từ reference của gen đó: rule `generate_E_reference_files` chạy
`scripts/newreference.py --gene E` trên `defaults/{serotype}/reference.gb`. Gắn tạm một mẫu lên cây gen E cần đúng
reference ấy, nên script này chạy nguyên script đó trên bản vendor, rồi viết thêm file GFF3 (Nextclade đọc toạ độ gen
từ GFF3) từ feature CDS của file GenBank vừa sinh. Kết quả được commit ở `app/pathogens/dengue/<serotype>/<gen>/`;
test ở bộ worker chạy lại script và so từng byte.

Cần Python có Biopython (Python của image `nextstrain/base`, cái chạy `augur`), không phải venv của backend:

    /usr/local/bin/python3 scripts/gene_reference.py            # trong container worker, thư mục /srv/backend
"""

import argparse
import subprocess
import sys
from pathlib import Path

from Bio import SeqIO

REPO = Path(__file__).resolve().parents[2]
WORKFLOW = REPO / "vendor" / "nextstrain-dengue" / "phylogenetic"
PATHOGEN = REPO / "backend" / "app" / "pathogens" / "dengue"
SEROTYPES = ("denv1", "denv2", "denv3", "denv4")


def gff3(genbank: Path) -> str:
    """GFF3 của các CDS trong `genbank`, cùng dạng với `genome_annotation.gff3` của dataset Nextclade."""
    record = SeqIO.read(genbank, "genbank")
    lines = ["##gff-version 3", f"##sequence-region {record.id} 1 {len(record)}"]
    for feature in record.features:
        if feature.type != "CDS":
            continue
        (name,) = feature.qualifiers["gene"]
        start, end = int(feature.location.start) + 1, int(feature.location.end)
        strand = "+" if feature.location.strand != -1 else "-"
        attributes = f"codon_start=1;gene={name};gene_name={name};"
        lines.append(f"{record.id}\tfeature\tgene\t{start}\t{end}\t.\t{strand}\t.\t{attributes}")
    return "\n".join(lines) + "\n"


def generate(gene: str, workflow: Path, out: Path, serotypes: tuple[str, ...]) -> list[Path]:
    written = []
    for serotype in serotypes:
        folder = out / serotype / gene
        folder.mkdir(parents=True, exist_ok=True)
        fasta, genbank = folder / "reference.fasta", folder / "reference.gb"
        subprocess.run(
            [
                sys.executable,
                str(workflow / "scripts" / "newreference.py"),
                "--reference",
                str(workflow / "defaults" / serotype / "reference.gb"),
                "--output-fasta",
                str(fasta),
                "--output-genbank",
                str(genbank),
                "--gene",
                gene,
            ],
            check=True,
            capture_output=True,  # Biopython cảnh báo về dòng LOCUS dài; không phải lỗi
        )
        annotation = folder / "annotation.gff3"
        annotation.write_text(gff3(genbank), encoding="ascii", newline="\n")
        written += [fasta, genbank, annotation]
    return written


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--gene", default="E")
    parser.add_argument("--workflow", type=Path, default=WORKFLOW, help="thư mục phylogenetic/ của workflow")
    parser.add_argument("--out", type=Path, default=PATHOGEN, help="thư mục cấu hình của mầm bệnh")
    parser.add_argument("--serotypes", nargs="+", default=list(SEROTYPES))
    args = parser.parse_args()
    for path in generate(args.gene, args.workflow, args.out, tuple(args.serotypes)):
        print(path)


if __name__ == "__main__":
    main()
