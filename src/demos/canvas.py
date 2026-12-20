import math
import pyodide_js

cv = pyodide_js.canvas.getCanvas2D()
ctx = cv.getContext('2d')
ctx.fillStyle = '#000'
ctx.fillRect(0, 0, cv.width, cv.height)

N = 64
for i in range(N):
    a = i / N * 6 * math.pi
    r = 12 + i * 3.4
    ctx.fillStyle = f'hsl({i * 360 / N}, 85%, 60%)'
    ctx.fillRect(cv.width / 2 + r * math.cos(a) - 7, cv.height / 2 + r * math.sin(a) - 7, 14, 14)

print('drew', N, 'squares')