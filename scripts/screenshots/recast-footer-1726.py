# One-off for #83 (1.7.26): rewrote the demo cast footers to the current order and words, and drew the beside-prompt cache cell.
# Run once on 2026-12-18 over scripts/screenshots/casts/*.cast.txt; kept for the record, not part of the build.
# Re-running it on the converted casts would do nothing useful (the old footer forms are gone).
import re, sys, io
files = ['hero','with','levels','radar','handoff','inbox-batcher','lean-gate','tiering-guard','usage-meter']
BASE='scripts/screenshots/casts/'
def seg_footer(text):
    """text like '{dim}  a · b' -> (prefix, tokens)"""
    m = re.match(r'^(\{dim\}\s*)(.*)$', text)
    return m.group(1), m.group(2).split(' · ')
def convert(text):
    pre, toks = seg_footer(text)
    limits=[];state=[];branch=[];rest=[];inbox=[];tier=[];lean=[]
    cache=None; call=None
    i=0
    while i < len(toks):
        t=toks[i]; i+=1
        if re.match(r'^\d+k ctx', t): continue
        if re.match(r'^\$[\d.]+/call$', t): call=t[:-5]; continue
        if t.startswith('session ') or re.match(r'^[A-Z][a-z]{2} \$', t): rest.append(t); continue
        if re.match(r'^(5h|7d) ', t): limits.append(t); continue
        if t.startswith('cache '): cache=t[6:]; continue
        if t=='clean' or t.endswith(' dirty') or t.endswith(' conflicted') or t.startswith('PR #') or t.startswith('CI ') or t.endswith(' failed'): state.append(t); continue
        if t.startswith('agents '): tier.append(t[7:].replace(' ','×')); continue
        if re.match(r'^(haiku|sonnet|opus) \d+$', t): tier.append(t.replace(' ','×')); continue
        if t.endswith(' routed'): tier.append(t); continue
        if t.startswith('inbox'): inbox.append(t); continue
        if re.match(r'^\d+ off$', t): lean.append(t); continue
        if t.startswith('~') and t.endswith('tok kept out'): lean.append(t[1:].replace(' tok kept out',' kept')); continue
        branch.append(t)
    out = limits+state+branch+rest+inbox+tier+lean
    return pre+' · '.join(out), cache, call
def cellrule(cols, text, ):
    return '{dim}'+'─'*(cols-11)+' '+text.ljust(10)
for name in files:
    path=BASE+name+'.cast.txt'
    raw=open(path,encoding='utf8',newline='').read()
    nl='\r\n' if '\r\n' in raw else '\n'
    lines=raw.replace('\r\n','\n').split('\n')
    cols=int(re.search(r'^cols:\s*(\d+)',raw,re.M).group(1))
    # frame boundaries
    heads=[i for i,l in enumerate(lines) if l.startswith('--- ')]
    out=lines[:heads[0]]
    frames=[]
    for k,h in enumerate(heads):
        end=heads[k+1] if k+1<len(heads) else len(lines)
        frames.append((lines[h], lines[h+1:end]))
    # frame0 rows
    h0,body0=frames[0]
    # find prompt row
    prow=None
    for idx,l in enumerate(body0):
        if re.match(r'^(\{bold\})?❯',l) and idx>0 and body0[idx-1]=='{rule}' and idx+1<len(body0) and body0[idx+1]=='{rule}': prow=idx+1  # 1-based
    footers=[(idx+1,l) for idx,l in enumerate(body0) if re.match(r'^\{dim\}\s+(\d+k ctx|session)',l)]
    assert footers,name
    frow=footers[-1][0]
    idle0 = 'cache ' in body0[frow-1]
    cell = {'on':False,'top':None}
    newframes=[]
    cur_cache=None; cur_call=None
    for fi,(h,body) in enumerate(frames):
        patch = 'patch' in h
        nb=[]
        if not patch:
            new=list(body)
            conv,cache,call=convert(new[frow-1])
            new[frow-1]=conv
            idle = cache is not None
            if idle:
                cur_cache,cur_call=cache,call
                new[prow-2]=cellrule(cols,'cache '+cache); new[prow]=cellrule(cols,'next '+call)
                cell['on']=True; cell['top']='cache '+cache
            newframes.append((h,new)); continue
        adds={}
        footer_idx=None
        for l in body:
            m=re.match(r'^(\d+)\| ?(.*)$',l)
            if m and int(m.group(1))==frow:
                conv,cache,call=convert(m.group(2)); adds[frow]=conv
                idle = cache is not None
                if idle:
                    cur_cache,cur_call=cache,call
                    top='cache '+cache
                    if not cell['on'] or cell['top']!=top:
                        adds[prow-1]=cellrule(cols,top); adds[prow+1]=cellrule(cols,'next '+call); cell['on']=True; cell['top']=top
                else:
                    if cell['on']:
                        adds[prow-1]='{rule}'; adds[prow+1]='{rule}'; cell['on']=False
        for l in body:
            m=re.match(r'^(\d+)\| ?(.*)$',l)
            if m:
                n=int(m.group(1))
                if n in adds and n in (frow,): continue
                if n in adds: continue
            nb.append(l)
        for n,t in adds.items():
            nb.append(f'{n}| {t}')
        # sort patch lines by row; keep non-patch lines (blank) at the end
        pl=[l for l in nb if re.match(r'^\d+\|',l)]
        ot=[l for l in nb if not re.match(r'^\d+\|',l)]
        pl.sort(key=lambda l:int(l.split('|')[0]))
        newframes.append((h,pl+ot))
    res=list(lines[:heads[0]])
    for h,b in newframes:
        res.append(h); res+=b
    open(path,'w',encoding='utf8',newline='').write(nl.join(res))
    print(name,'ok',prow,frow,idle0)
