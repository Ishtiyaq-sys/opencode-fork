"""Optional browser verification: pip install playwright; install Chromium or set CHROMIUM."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    page=b.new_page(viewport={'width':920,'height':1100}); errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    # Container blocks file:// navigation by administrator policy. Load the exact HTML bytes instead.
    page.set_content((root/'preview.html').read_text(),wait_until='load');page.wait_for_function('!!window.etherealV5')
    def click(group,value):page.locator(f'#{group} button[data-value="{value}"]').click()
    click('speeds','0')
    assert page.locator('#main').inner_text().count('\n')>=17
    for skin in ['Ethereal','Wraith','Seraph','Vesper','Relic','Aeon']:
        click('skins',skin); assert page.locator('#name').inner_text()==skin.upper()
    for action in ['Idle','Materialize','Thinking','Research','Working','Spawning','Absorbing','Compacting','Repairing','Scanning','Evolving','Talking','Sleeping','Success','Listening','Approval','Shielding','Switching','Merging','Error']:
        click('actions',action);assert action.upper() in page.locator('#signal').inner_text() or action=='Sleeping' and 'DORMANT' in page.locator('#signal').inner_text()
    for level in range(1,11):
        page.locator('#level').evaluate('(e,v)=>{e.value=v;e.dispatchEvent(new Event("input"))}',level)
        assert page.locator('#num').inner_text()==f'{level:02} / 10'
    for theme in ['Spectral','Monochrome','Amber CRT','Phosphor','Arctic','Void','Blood Moon','Solar','Ocean','Sakura','Copper','Obsidian']:
        click('themes',theme);assert page.locator(f'#themes button[data-value="{theme}"]').get_attribute('aria-pressed')=='true'
    click('pixels','XL');click('pixels','Medium');click('colorMode','Fixed');click('colorMode','Task-aware')
    page.locator('#spawn').click();assert page.locator('#childCount').inner_text()=='4 ENTITIES'
    page.locator('#childSkin').select_option('Vesper');page.locator('#childRole').select_option('Computer use');page.locator('#childActivity').select_option('Working')
    assert page.locator('#cr3').inner_text()=='Computer use'
    page.locator('#merge').click();assert page.locator('#childCount').inner_text()=='3 ENTITIES'
    page.locator('#arena').click();assert 'TALKING' in page.locator('#signal').inner_text()
    for mode in ['Activities','Evolution','Workflow','Manual']:
        page.locator(f'input[name="mode"][value="{mode}"]').check()
        assert page.evaluate('window.etherealV5.studio.cfg.mode')==mode
    # Check exact compaction timeline at fixed time without running a timer.
    page.evaluate('''()=>{let x=window.etherealV5;x.apply({skin:'Ethereal',level:7,theme:'Spectral',action:'Compacting',mode:'Manual',speed:'0'});x.studio.local=3.2;x.render(x.studio.frame())}''')
    assert page.locator('#operation').inner_text()=='MEMORY CORE';assert page.locator('#percent').inner_text()=='100%'
    page.locator('#shell').screenshot(path=str(root/'reference/preview-compaction.png'))
    page.evaluate('''()=>{let x=window.etherealV5;x.apply({skin:'Seraph',level:10,action:'Evolving',mode:'Manual',speed:'0',theme:'Spectral'});x.studio.local=3.6;x.render(x.studio.frame())}''')
    page.locator('#shell').screenshot(path=str(root/'reference/preview-seraph-10.png'))
    page.locator('#reset').click();click('speeds','0');page.locator('#shell').screenshot(path=str(root/'reference/preview-default.png'))
    assert page.evaluate('window.etherealV5.studio.cfg.level')==3
    page.set_viewport_size({'width':375,'height':812});page.wait_for_timeout(100)
    assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
    assert not errors,errors
    b.close()
    print('Browser smoke PASS: all 6 skins, 20 actions, 10 levels, 12 themes; pixel/color/speed controls; child customization, spawn/merge, click interaction, all 4 modes, compaction core, reset, mobile width. No JS errors. HTML loaded directly due to container file:// policy.')
