from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
p=Path(__file__).resolve().parents[1]/'assets'
p.mkdir(exist_ok=True)
im=Image.new('RGBA',(256,256),(0,0,0,0))
d=ImageDraw.Draw(im)
d.rounded_rectangle((5,5,251,251),radius=58,fill='#1d5f49')
font=ImageFont.truetype('C:/Windows/Fonts/segoeuib.ttf',164)
d.text((38,-1),'m',font=font,fill='#f4f7ee')
d.ellipse((192,168,213,189),fill='#b7d7bf')
im.save(p/'icon.png')
im.save(p/'icon.ico',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
