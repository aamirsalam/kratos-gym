"""Draws fake, filled-in Kratos Gym admission forms (page 1) for trying the form scan.

Run once on Windows (uses its handwriting fonts):  python tools/make-fake-forms.py
Writes tests/fixtures/fake-form-1.jpg .. -3.jpg. Every name and number is made up.
Religion, caste, DOB and measurements are filled in on purpose: the scan must ignore them.
"""
import os, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FONTS = 'C:/Windows/Fonts/'
PRINT = ImageFont.truetype(FONTS + 'arialbd.ttf', 30)
SMALL = ImageFont.truetype(FONTS + 'arial.ttf', 26)
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tests', 'fixtures')

FORMS = [
    dict(no='121', date='04/12/2026', name='Test Person One', address='12 Fake Street, Sample Nagar', religion='Xxxx', caste='Yyyy',
         mob='98765 43210', res='', gender='Male', dob='01/01/1999', age='27', height='170', weight='68', chest='38', arms='13',
         guardian='Sample Parent 98765 43211', type='Monthly', exp='None', target='Build strength', hand='segoepr.ttf'),
    dict(no='122', date='06/12/2026', name='Demo Member Two', address='Flat 4, Example Towers', religion='Xxxx', caste='Yyyy',
         mob='91234 56780', res='91234 56781', gender='Female', dob='15/08/2004', age='22', height='158', weight='55', chest='32', arms='10',
         guardian='Demo Guardian 91234 56782', type='3 months', exp='6 months', target='Lose weight', hand='Inkfree.ttf'),
    dict(no='123', date='10/12/2026', name='Fake Name Three', address='Near Test Junction', religion='', caste='',
         mob='90000 11111', res='', gender='M', dob='', age='16', height='', weight='', chest='', arms='',
         guardian='Fake Father 90000 22222', type='Yearly', exp='', target='Fitness', hand='segoesc.ttf'),
]
ROWS = [('Admin No', 'no'), ('Admin Date', 'date'), ('Member Name', 'name'), ('Address', 'address'), ('Religion', 'religion'), ('Caste', 'caste'),
        ('Phone Mob', 'mob'), ('Res', 'res'), ('Gender', 'gender'), ('DOB', 'dob'), ('Age', 'age'), ('Height', 'height'), ('Weight', 'weight'),
        ('Chest', 'chest'), ('Arms', 'arms'), ('Name & Mob of Guardian', 'guardian'), ('Type of Membership', 'type'),
        ('Previous Experience', 'exp'), ('Target', 'target')]

for i, f in enumerate(FORMS, 1):
    rnd = random.Random(i)
    img = Image.new('RGB', (1240, 1754), (247, 245, 238))
    d = ImageDraw.Draw(img)
    hand = ImageFont.truetype(FONTS + f['hand'], 34)
    d.text((620, 70), 'KRATOS GYM', font=ImageFont.truetype(FONTS + 'arialbd.ttf', 56), fill=(20, 20, 20), anchor='mm')
    d.text((620, 130), 'MEMBERSHIP FORM', font=PRINT, fill=(20, 20, 20), anchor='mm')
    y = 210
    for label, key in ROWS:
        d.text((80, y), label + ' :', font=SMALL, fill=(30, 30, 30))
        x0 = 80 + d.textlength(label + ' :', font=SMALL) + 16
        d.line((x0, y + 34, 1160, y + 34), fill=(90, 90, 90), width=2)
        if f[key]:
            d.text((x0 + 10 + rnd.randint(-4, 6), y - 6 + rnd.randint(-3, 3)), f[key], font=hand, fill=(25, 40, 120))
        y += 74
    d.text((80, y + 20), 'Signature of member', font=SMALL, fill=(30, 30, 30))
    img = img.rotate(rnd.uniform(-1.5, 1.5), expand=False, fillcolor=(200, 200, 200), resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(0.6))
    img.save(os.path.join(OUT, f'fake-form-{i}.jpg'), quality=80)
    print('wrote', f'fake-form-{i}.jpg')
