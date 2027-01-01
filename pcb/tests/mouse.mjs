export function mouse(page, type) {
  const screen = (x, y) =>
    page.locator('#board').evaluate(
      (svg, [x, y]) => {
        const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM())
        return [p.x, p.y]
      },
      [x, y],
    )
  const shot = async (name) => {
    if (process.env.PCB_SHOTS)
      await page.screenshot({ path: process.env.PCB_SHOTS + '/' + type.name() + '-' + name + '.png' })
  }
  const drag = async (a, b, button = 'left') => {
    await page.mouse.move(...(await screen(...a)))
    await page.mouse.down({ button })
    await page.mouse.move(...(await screen(...b)), { steps: 12 })
    await page.mouse.up({ button })
  }
  return { screen, shot, drag }
}
