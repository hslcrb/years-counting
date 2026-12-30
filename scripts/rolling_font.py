"""Build a renamed KS X 1001 subset. See public/rolling/OFL.txt and docs/ROLLING.md."""
import sys
from fontTools.ttLib import TTFont
from fontTools import subset

font = TTFont(sys.argv[1])
keep = set(range(32, 128)) | set(range(0x3131, 0x318F))
for code in range(0xac00, 0xd7a4):
    if len(chr(code).encode('euc_kr')) == 2:
        keep.add(code)
sub = subset.Subsetter()
sub.populate(unicodes=keep)
sub.subset(font)
for record in font['name'].names:
    if record.nameID in (1, 3, 4, 6, 16):
        record.string = ('WinterDesk' if record.nameID == 6 else 'Winter Desk').encode(record.getEncoding())
font.flavor = 'woff2'
font.save('public/rolling/ink.woff2')
