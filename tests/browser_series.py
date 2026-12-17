"""Run against a local server or the deployed app. Only synthetic media are used."""
import csv
import io
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

url = sys.argv[1]
baseline = os.getenv('BASELINE_URL')
hd = bool(os.getenv('FULL_HD'))
width, height = (1920, 1080) if hd else (320, 256)


def synthetic(folder):
    # A textured dark rectangle moving on a white field.
    rng = random.Random(2)
    texture = Image.frombytes('L', (100, 200), bytes(rng.randrange(15, 90) for _ in range(20000)))
    movie = folder / 'sample.webm'
    with subprocess.Popen(['ffmpeg', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray',
                           '-s', f'{width}x{height}', '-r', '25', '-i', '-', '-c:v', 'libvpx-vp9',
                           '-threads', '2', '-lossless', '1', '-pix_fmt', 'yuv444p', str(movie)],
                          stdin=subprocess.PIPE) as proc:
        for i in range(30):
            im = Image.new('L', (width, height), 255)
            im.paste(texture, (96 + i % 16, 0))
            im.putpixel((0, height-1), 110)
            if i == 0:
                im.save(folder / 'sample.png')
            proc.stdin.write(im.tobytes())
    assert proc.returncode == 0
    return movie


def load(page, target):
    page.goto(target)
    page.set_input_files('#files', movie)
    page.wait_for_function('video.readyState>=2')
    page.fill('#videoEnd', '1')


def download(selector):
    with p.expect_download(timeout=90000) as d:
        p.click(selector)
    return d.value.path()


def ready():
    p.wait_for_function("!document.querySelector('main').inert", timeout=120000)
    assert '処理できません' not in p.inner_text('#seriesMessage'), p.inner_text('#seriesMessage')


def frame(n):
    p.locator('#frames button').nth(n-1).click()


def edit(x, y):
    c = p.locator('#surface')
    box = c.bounding_box()
    c.click(position={'x': x*box['width']/width, 'y': y*box['height']/height})


def state():
    return ev("""async()=>{
        const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
        return Promise.all(timeline.frames.map(async f=>[
            await digest(f.frame.getContext('2d').getImageData(0,0,f.frame.width,f.frame.height).data),
            await digest(f.auto),await digest(f.hairMask.mask),f.roi,f.result,
            f.included,f.reason,f.reviewed,f.time,f.normalized
        ]))
    }""")


def compare(before):
    after=state()
    assert len(before)==len(after)
    for i,(a,b) in enumerate(zip(before,after)):
        for j,(x,y) in enumerate(zip(a,b)):
            assert x==y,(i,j,x,y)


def run():
    p.click('#videoRun')
    ready()


def check_grid():
    load(p, url)
    assert p.title() == 'Hair Gloss Lab v0.9.1'
    p.fill('#videoPoints', '4')
    p.click('#extract')
    ready()
    assert p.locator('#frames button').count() == 4
    frame(1)
    assert p.input_value('#editMethod') == 'grid'
    assert p.is_checked('#gridVisible')
    before = state()
    original = ev('timeline.frames[0].frame.toDataURL()')

    def mask():
        return bytes(ev('Array.from(timeline.frames[0].hairMask.mask)'))

    def cell(data, x, y, side, value):
        result = bytearray(data)
        for row in range(y, min(y+side, height)):
            start = row*width+x
            size = min(side, width-x)
            result[start:start+size] = bytes([value])*size
        return bytes(result)

    start = mask()
    p.select_option('#tool', 'add')
    edit(16, 16)
    assert mask() == cell(start, 0, 0, 64, 1)
    assert state()[1:] == before[1:]
    p.select_option('#tool', 'erase')
    edit(16, 16)
    assert mask() == start
    p.select_option('#gridSize','32')
    p.select_option('#tool', 'toggle')
    # Jump across cells in one event, then backtrack over the same row.
    surface = p.locator('#surface')
    surface.scroll_into_view_if_needed()
    box = surface.bounding_box()

    def move(x, y):
        p.mouse.move(box['x']+x*box['width']/width, box['y']+y*box['height']/height)

    move(16, 48)
    p.mouse.down()
    move(80, 48)
    move(16, 48)
    p.mouse.up()
    expected = start
    for x in [0, 32, 64]:
        expected = cell(expected, x, 32, 32, 1)
    assert mask() == expected
    p.click('#undo')
    assert mask() == start
    p.click('#redo')
    assert mask() == expected
    print('PASS grid add, erase, drag, revisits, single-stroke history and isolation')

    display = ev('surface.toDataURL()')
    p.uncheck('#gridVisible')
    assert display != ev('surface.toDataURL()')
    p.select_option('#gridSize','128')
    assert mask() == expected
    p.check('#gridVisible')
    p.select_option('#gridSize','32')
    p.select_option('#editMethod','brush')
    assert mask() == expected
    edit(40, 110)
    mixed = mask()
    assert mixed != expected
    p.select_option('#editMethod','grid')
    assert mask() == mixed
    p.click('#undo')
    assert mask() == expected
    p.click('#undo')
    assert mask() == start
    p.click('#redo')
    p.click('#redo')
    assert mask() == mixed
    for n in range(2, 5):
        p.click('#next')
        assert p.input_value('#gridSize') == '32' and p.input_value('#editMethod') == 'grid'
        edit(16, 16)
        assert ev(f'timeline.frames[{n-1}].manual')
        p.click('#undo')
        assert state()[n-1] == before[n-1]
        p.click('#redo')
    p.click('#prev')
    p.click('#backList')
    frame(1)
    assert mask() == mixed
    print('PASS four frames, tools, grid visibility, navigation and independent undo/redo')

    for zoom, x in [('in', 0), ('out', 32)]:
        p.click('#fit')
        p.click('#'+zoom)
        edit(x+16, 16)
        mixed = cell(mixed, x, 0, 32, 1)
        assert mask() == mixed
    p.click('#fit')
    run()
    assert mask() == mixed and ev('timeline.frames[0].frame.toDataURL()') == original
    values = ev('timeline.frames[0].result')
    assert values['status'] == 'ok' and values['maskArea'] == sum(mixed)
    row = next(csv.DictReader(io.StringIO(download('#videoCSV').read_text('utf-8-sig'))))
    assert row['app_version'] == '0.9.1' and int(row['final_mask_area_px']) == sum(mixed)
    assert float(row['beta']) == values['beta'] and float(row['D']) == values['D']
    binary = Image.open(download('[data-png=mask]')).convert('L')
    assert binary.tobytes() == bytes(255*x for x in mixed)
    with Image.open(download('[data-png=original]')) as source:
        black = Image.new('RGB', source.size)
        roi = Image.composite(source.convert('RGB'), black, binary)
        assert Image.open(download('[data-png=roi]')).convert('RGB').tobytes() == roi.tobytes()
    print('PASS zoom, final mask, analysis, CSV, binary PNG, ROI PNG', sum(mixed), values['beta'], values['D'])

    if os.getenv('V09_URL'):
        old = browser.new_page()
        old.on('dialog',lambda d:d.accept())
        load(old, os.environ['V09_URL'])
        assert old.title() == 'Hair Gloss Lab v0.9'
        old.fill('#videoPoints', '4')
        old.click('#extract')
        old.wait_for_function('timeline.frames.length===4')
        assert old.evaluate('timeline.frames[0].frame.toDataURL()') == original
        old.evaluate('m=>timeline.frames[0].hairMask.mask.set(m)', list(mixed))
        old.click('#videoRun')
        old.wait_for_function('!!timeline.frames[3].result')
        assert old.evaluate('timeline.frames[0].result') == values
        with old.expect_download() as legacy:
            old.click('#projectSave')
        legacy_file = folder/'legacy.zip'
        legacy.value.save_as(legacy_file)
        old.close()
        print('PASS exact v0.9.0 result comparison')
    saved = state()
    project = download('#projectSave')
    p.reload()
    p.set_input_files('#projectFile', project)
    ready()
    compare(saved)
    frame(1)
    assert p.input_value('#gridSize') == '32'
    p.select_option('#gridSize','64')
    p.select_option('#editMethod','brush')
    p.select_option('#editMethod','grid')
    compare(saved)
    edit(16, 16)
    assert ev('timeline.frames[0].stale && !timeline.frames[0].result && !!timeline.frames[1].result')
    print('PASS mixed project and analysis invalidation')
    if os.getenv('V09_URL'):
        p.set_input_files('#projectFile',legacy_file)
        ready()
        assert mask() == mixed and ev('timeline.frames[0].result') == values
        print('PASS v0.9.0 project import')


def check():
    load(p, url)
    assert 'v0.9' in p.title()
    start = time.monotonic()
    p.click('#extract')
    ready()
    assert p.locator('#frames button').count() == 20
    times = ev('timeline.frames.map(f=>[f.time,f.normalized])')
    assert times == [[i/19,100*(i/19)] for i in range(20)]
    print('PASS 1, extraction seconds', round(time.monotonic()-start, 2))
    if baseline:
        old = browser.new_page()
        load(old, baseline)
        old.click('#videoRun')
        old.wait_for_function('window.videoRows?.length===5')
        original = old.evaluate('videoRows')
        old.close()
        p.fill('#videoPoints', '5')
        p.click('#extract')
        ready()
        run()
        results = ev('timeline.frames.map(f=>f.result)')
        for a,b in zip(original,results):
            for k in ['beta','D','betaSD','DSD','patchCount','maskArea','hair_width_px']:
                assert a[k] == b[k], (a,b)
        print('PASS 7 v0.8 vs v0.9', [(r['beta'],r['D']) for r in results])
        p.fill('#videoPoints', '20')
        p.click('#extract')
        ready()
    frame(10)
    p.select_option('#editMethod','brush')
    mask = lambda: ev("timeline.frames.slice(8,11).map(f=>Array.from(packMask(f.hairMask.mask)).join(','))")
    before = mask()
    edit(40, 80)
    after = mask()
    assert before[0] == after[0] and before[1] != after[1] and before[2] == after[2]
    p.click('#next')
    p.click('#prev')
    assert after == mask()
    p.click('#undo')
    assert before == mask()
    p.click('#redo')
    assert after == mask()
    p.click('#approve')
    frame(11)
    p.uncheck('#include')
    p.fill('#reason','除外テスト')
    frame(10)
    start = time.monotonic()
    run()
    assert after == mask()
    assert times == ev('timeline.frames.map(f=>[f.time,f.normalized])')
    assert ev('timeline.frames[10].result===null')
    f = 'timeline.frames[9]'
    result = ev(f+'.result')
    assert result['maskArea'] == ev(f+'.hairMask.mask.reduce((a,b)=>a+b,0)')
    assert result['status']=='ok',result
    print('PASS 2–5,9',result['maskArea'],'px; analysis seconds',round(time.monotonic()-start,2))
    if hd:
        print('Full HD renderer heap sample',ev('performance.memory?.usedJSHeapSize'))
        print('Full HD Chromium RSS KiB including subprocesses and shared pages',
              sum(int(s) for s in subprocess.check_output(['ps','-C','chromium','-o','rss=']).split()))
        return
    # Exercise actual normal scene run with the same input and mask.
    ev("""()=>{const f=timeline.frames[9],s=scenes[0];
        Object.assign(s,{frame:f.frame,file:'frame10',time:f.time,hairMask:f.hairMask});
        maskChanged(s)}""")
    p.click('#run')
    normal = ev('[scenes[0].result.psd.value,scenes[0].result.dbc.value]')
    assert normal == [result['beta'],result['D']]
    print('PASS 6',normal)
    data = download('#videoCSV').read_bytes()
    assert data.startswith(b'\xef\xbb\xbf')
    rows = list(csv.DictReader(io.StringIO(data.decode('utf-8-sig'))))
    assert len(rows)==20
    row = rows[9]
    assert row['reviewed']==row['manually_edited']=='true'
    assert int(row['final_mask_area_px'])==int(row['maskArea'])==result['maskArea']
    assert int(row['mask_added_px'])>0 and float(row['time'])==9/19 and row['frame_index']=='10'
    assert rows[10]['status']=='excluded' and rows[10]['exclusion_reason']=='除外テスト'
    assert not rows[10]['beta'] and not rows[10]['hair_area_px2']
    binary = Image.open(download('[data-png=mask]')).convert('L')
    expected = bytes(ev('Array.from(timeline.frames[9].hairMask.mask,x=>255*x)'))
    assert binary.tobytes() == expected
    with zipfile.ZipFile(download('#allPNG')) as z:
        assert z.testzip() is None and len(z.namelist())==80
        assert Image.open(io.BytesIO(z.read('sample_frame_010_mask.png'))).convert('L').tobytes()==expected
    print('PASS 10,11 CSV and 80 PNGs')
    p.select_option('#seriesMode','single')
    p.fill('#side','90')
    p.press('#side','Enter')
    p.click('#allSize')
    ready()
    p.check('#fixed')
    p.select_option('#tool','move')
    p.locator('#surface').scroll_into_view_if_needed()
    box=p.locator('#surface').bounding_box()
    p.mouse.move(box['x']+130,box['y']+90)
    p.mouse.down()
    p.mouse.move(box['x']+200,box['y']+135,steps=4)
    p.mouse.up()
    assert ev('timeline.frames.every(f=>f.roi.w===90)&&timeline.frames[9].roi.x!==timeline.frames[8].roi.x')
    print('PASS 8 fixed ROI')
    run()
    # Compare losslessly via browser-side digests to avoid transmitting raw pixels.
    before = state()
    project = download('#projectSave')
    p.reload()
    p.set_input_files('#projectFile',project)
    ready()
    compare(before)
    frame(10)
    run()
    compare(before)
    p.select_option('#tool','erase')
    edit(40,80)
    assert ev('timeline.frames[9].result===null && timeline.frames[9].stale && !!timeline.frames[8].result')
    assert '再解析が必要' in p.inner_text('#frameState')
    print('PASS 12–13 lossless project, reanalysis and invalidation')
    p.set_input_files('#files',folder/'sample.png')
    p.wait_for_function('image.naturalWidth>0')
    p.get_by_text('現在の入力を登録',exact=True).first.click()
    p.get_by_text('毛髪を自動抽出',exact=True).first.click()
    for m in ['single','mask','patch']:
        p.select_option('#analysisMode',m)
        p.click('#run')
        assert ev('Number.isFinite(scenes[0].result.psd.value)&&Number.isFinite(scenes[0].result.dbc.value)')
    panel = p.locator('#scenes .panel').first
    panel.get_by_text('マスク編集').check()
    scene_canvas = panel.locator('canvas').first
    area = ev('scenes[0].metrics.hair_area_px2')
    for expected in [area+64*64, area]:
        scene_canvas.click(position={'x':20,'y':20})
        assert ev('scenes[0].metrics.hair_area_px2') == expected
    print('PASS 14 scene upload, three modes and original grid toggle')


with tempfile.TemporaryDirectory() as directory, sync_playwright() as pw:
    folder = Path(directory)
    movie = synthetic(folder)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'))
    p = browser.new_page()
    errors = []
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('dialog',lambda d:d.accept())
    p.set_default_timeout(15000)
    ev = p.evaluate
    if not hd:
        check_grid()
    check()
    assert not errors,errors
    browser.close()
