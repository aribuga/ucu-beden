import concurrent.futures, hashlib, json, os, pathlib, subprocess, time, urllib.parse, urllib.request
from html.parser import HTMLParser

class Images(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []
    def handle_starttag(self, tag, attrs):
        if tag == 'img':
            src = dict(attrs).get('src')
            if src: self.urls.append(src)

release = os.environ['RELEASE']
expected = {r['stem']:r for r in json.loads(pathlib.Path('.airbrush-review/live-expected.json').read_text())}
ids = [key.rsplit('-',1) for key in expected]
ids = [tuple(key) for key in ids]
assert len(ids) == len(set(ids)) == 24
def fetch(url):
    request = urllib.request.Request(url, headers={'User-Agent':'UCU-BEDEN-release-check','Cache-Control':'no-cache'})
    with urllib.request.urlopen(request,timeout=22) as response:
        assert response.status == 200
        return response.read(),response.url
stamp = '?release='+release[:12]
def verify(task):
    date,kind = task
    page_path = ('poem' if kind=='poem' else 'dreams')+'/'+date+'/'
    asset = '/generated/visuals/'+date+'-'+kind+'.webp'
    golden = expected[date+'-'+kind]
    errors=[]
    for base in ('https://ucubeden.com/','https://aribuga.github.io/ucu-beden/','http://ucubeden.com/'):
        try:
            doc,url = fetch(base+page_path+stamp)
            tags=Images()
            tags.feed(doc.decode('utf-8'))
            selected = next(src for src in tags.urls if urllib.parse.urlsplit(src).path.endswith(asset))
            data,actual = fetch(urllib.parse.urljoin(url,selected)+stamp)
            assert len(data)==golden['size'] and hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()==golden['sha'], 'live bytes differ'
            return date+' '+kind+' '+str(len(data))+' '+url.split('?')[0]
        except Exception as e:
            errors.append(type(e).__name__+' '+str(e)[:110])
    raise RuntimeError(date+' '+kind+' '+str(errors))
pending = ids
for attempt in range(3):
    if attempt: time.sleep(25)
    retry = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for task,future in [(task,pool.submit(verify,task)) for task in pending]:
            try: print('LIVE',future.result(),flush=True)
            except Exception as e:
                print('PENDING',e,flush=True)
                retry.append(task)
    pending = retry
    if not pending: break
if pending: raise SystemExit('Live pages still unverified: '+str(pending))
print('Verified all 24 published pages and exact image bytes')
