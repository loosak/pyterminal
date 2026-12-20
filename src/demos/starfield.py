"""Starfield with a wandering vanishing point.

Desktop:    python starfield.py
pyterminal: import starfield
            await starfield.main(10)    # run for 10 seconds, then return to the prompt
"""

import asyncio
import math
import random

import pygame

W, H = 640, 480
STARS = 300
FAR = 600.0  # z at which a star spawns
FOCAL = 256.0  # perspective strength


def spawn(z=None):
    return [random.uniform(-W, W), random.uniform(-H, H), z or FAR]


async def main(seconds=None):
    pygame.init()
    screen = pygame.display.set_mode((W, H))
    pygame.display.set_caption("starfield")

    fade = pygame.Surface((W, H))  # black, translucent: leaves motion trails
    fade.set_alpha(48)
    clock = pygame.time.Clock()
    stars = [spawn(random.uniform(1, FAR)) for _ in range(STARS)]
    color = pygame.Color(0)
    t, frames, running = 0.0, 0, True

    while running and (seconds is None or t < seconds):
        dt = clock.tick(60) / 1000
        t += dt
        frames += 1
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False

        cx = W / 2 + 140 * math.sin(t * 0.7)
        cy = H / 2 + 90 * math.sin(t * 1.1)
        speed = 220 + 140 * math.sin(t * 0.4)

        screen.blit(fade, (0, 0))
        for s in stars:
            k = FOCAL / s[2]
            x0, y0 = cx + s[0] * k, cy + s[1] * k
            s[2] -= speed * dt
            if s[2] < 1:
                s[:] = spawn()
                continue
            k = FOCAL / s[2]
            x1, y1 = cx + s[0] * k, cy + s[1] * k
            color.hsva = ((t * 30 + s[2] * 0.3) % 360, 60, 100, 100)
            pygame.draw.line(screen, color, (x0, y0), (x1, y1), 1 + (s[2] < FAR / 3))

        pygame.display.flip()
        await asyncio.sleep(0)  # yield to the event loop; required in the browser

    print(f"{frames / max(t, 1e-9):.0f} fps over {t:.1f}s")


if __name__ == "__main__":
    asyncio.run(main())
