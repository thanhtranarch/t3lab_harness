# Report fonts

Noto Sans Regular and Bold, cut down to Latin and Vietnamese, embedded in the PDF issue reports
(`apps/core/src/reports/pdf.ts`, loaded and checked by `ttf.ts`). Licence: SIL Open Font License
1.1, text in `OFL.txt` (copied unchanged from the release). The OFL allows bundling, embedding and
redistributing the fonts with software, and modified versions (a subset is one); Noto declares no
Reserved Font Name, so the subsets keep the name Noto Sans.

| File | SHA-256 | Size |
|---|---|---|
| `NotoSans-Regular-LatinVi.ttf` | `a56d835e02cb60ddb98d6704acb455977b6bc06394224b27ae96ba3b5943e553` | 55 672 bytes |
| `NotoSans-Bold-LatinVi.ttf` | `99ac6d7ffb3ab15edebf733b1c77789505f2914519bcb8ec424c3e00b847cc75` | 55 692 bytes |
| `OFL.txt` | `cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a` | |

The SHA-256 values are pinned in `REPORT_FONTS` (`ttf.ts`); the Core refuses a changed file.

## How they were made

Source: the official Noto release `NotoSans-v2.015`
(`https://github.com/notofonts/latin-greek-cyrillic/releases/download/NotoSans-v2.015/NotoSans-v2.015.zip`,
SHA-256 `0c34df072a3fa7efbb7cbf34950e1f971a4447cffe365d3a359e2d4089b958f5`), files
`NotoSans/unhinted/ttf/NotoSans-Regular.ttf` (`f3961a9c…48b0e8`) and `NotoSans-Bold.ttf`
(`87cb2d84…72529d9`), and `OFL.txt`.

Subset with fontTools 4.55.0 (pinned; the output is byte-for-byte the same on a re-run):

```bash
for w in Regular Bold; do
  uvx --from fonttools==4.55.0 pyftsubset NotoSans/unhinted/ttf/NotoSans-$w.ttf \
    --unicodes="U+0000-024F,U+0300-036F,U+1EA0-1EF9,U+2010-2027,U+2030-203A,U+20AB,U+20AC,U+2122,U+2190-2193,U+2212,U+00A0-00FF" \
    --no-hinting --layout-features='' --drop-tables+=GSUB,GPOS,GDEF,DSIG \
    --name-IDs='*' --name-languages='*' --output-file=NotoSans-$w-LatinVi.ttf
done
```

Covered: Basic Latin, Latin-1, Latin Extended-A and -B (U+0000–024F), combining marks
(U+0300–036F), Vietnamese (U+1EA0–1EF9), dashes, quotes, the bullet and ellipsis, ‰, ₫, €, ™ and
the minus sign. Noto Sans has no arrows (U+2190–2193 are requested but not in the font); the PDF
writes `->` for them. Other letters (for example CJK) are printed as `?`; the CSV and BCF keep the
full text.
