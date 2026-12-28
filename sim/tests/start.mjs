export async function openRC(page) {
  // Platform checks also run against released images that open RC automatically.
  await page.waitForSelector('#projects[open], #values strong')
  if (await page.locator('#projects').count()) {
    await page.click('#rc')
    await page.waitForSelector('#projects', { state: 'hidden' })
    await page.click('#run')
  }
  await page.waitForSelector('#values strong')
}
