# Builds tests/fixtures/qr.json: reference QR matrices from segno (a known-good encoder) for the
# inputs public/qr.js must reproduce exactly. Run once when the inputs change:
#   python tools/make-qr-fixtures.py        (needs: pip install segno; tests do not)
import json, pathlib, segno
from segno import encoder, consts

# segno pads a byte-aligned stream with a whole extra 0x00 byte (8 - 0 = 8 bits). ISO/IEC 18004 7.4.10 adds
# padding bits only when the stream does not end on a codeword boundary, so fix that before building fixtures.
def _padding_bits(buff, version, length):
    if version not in (consts.VERSION_M1, consts.VERSION_M3):
        buff.extend([0] * ((8 - length % 8) % 8))
encoder.write_padding_bits = _padding_bits

INPUTS = [
    'A',
    'https://kratos.example/join.html?k=AbCdEfGhIjKlMnOpQrStUvWx',
    'x' * 150,
    'नमस्ते',
]
out = []
for text in INPUTS:
    q = segno.make(text, error='m', mode='byte', boost_error=False, micro=False, encoding='utf-8')
    out.append({'text': text, 'version': q.version, 'mask': q.mask,
                'rows': [''.join('1' if c else '0' for c in row) for row in q.matrix]})
path = pathlib.Path(__file__).resolve().parent.parent / 'tests' / 'fixtures' / 'qr.json'
path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
print('wrote', path, [(o['version'], o['mask'], len(o['rows'])) for o in out])
