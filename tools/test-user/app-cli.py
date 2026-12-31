#!/usr/bin/env python3
import json,sys,urllib.request,os
r=urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request("http://127.0.0.1:%s"%os.environ.get("BROWSER_PORT","5601"),json.dumps(sys.argv[1:] or ["help"]).encode()),timeout=170)
print(r.read().decode())
