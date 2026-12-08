"""Discover registered Tauri command signatures. No Rust compilation/dependencies."""
import json, re
from pathlib import Path

def split(value):
    parts, start, depth = [], 0, 0
    for index, char in enumerate(value):
        if char in '<([{': depth += 1
        elif char in '>)]}': depth -= 1
        elif char == ',' and depth == 0:
            parts.append(value[start:index].strip()); start = index + 1
    if value[start:].strip(): parts.append(value[start:].strip())
    return parts

def commands(root):
    lib=(root/'src-tauri/src/lib.rs').read_text()
    handler=lib.split('tauri::generate_handler![',1)[1].split(']',1)[0]
    registered={part.strip().split('::')[-1] for part in handler.split(',') if part.strip()}
    found={}
    for path in sorted((root/'src-tauri/src').glob('*.rs')):
        source=path.read_text()
        for match in re.finditer(r'#\[tauri::command(?:\([^\]]*\))?\](?:\s*#\[[^\]]*\]|\s*//[^\n]*)*\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*\(',source):
            name=match.group(1)
            if name not in registered: continue
            start=match.end(); depth=1; end=start
            while depth:
                if source[end]=='(': depth+=1
                elif source[end]==')': depth-=1
                end+=1
            params={}
            for param in split(source[start:end-1]):
                field, typ=param.split(':',1); field=field.strip(); typ=typ.strip()
                if re.search(r'(?:\bState\s*<|\bWebviewWindow\b|\bAppHandle\b)',typ): continue
                camel=re.sub(r'_([a-z])',lambda m:m.group(1).upper(),field)
                params[camel]=re.sub(r'\s+',' ',typ)
            result=source[end:source.index('{',end)].strip()
            result=re.sub(r'\s+',' ',result.removeprefix('->').strip()) or '()'
            found[name]={'arguments':params,'result':result}
    missing=registered-found.keys()
    if missing: raise ValueError(f'Unresolved registered commands: {sorted(missing)}')
    return dict(sorted(found.items()))

if __name__=='__main__':
    import sys
    root=Path(__file__).resolve().parent.parent
    output=root/'src/lib/nativeCommandSchema.json'
    content=json.dumps(commands(root),indent=2)+'\n'
    signatures=json.loads(content)
    ts='// Generated from registered Rust command signatures. Do not edit.\nexport interface NativeSignatures {\n'
    for name, signature in signatures.items():
        fields='; '.join(f'{field}: {json.dumps(typ)}' for field,typ in signature['arguments'].items())
        ts+=f'  {json.dumps(name)}: {{ arguments: {{ {fields} }}; result: {json.dumps(signature["result"])} }};\n'
    ts+='}\nexport const nativeCommandNames = '+json.dumps(list(signatures))+' as const;\n'
    target=root/'src/lib/nativeSignatures.generated.ts'
    if '--check' in sys.argv:
        if target.read_text()!=ts: raise SystemExit('Native signatures changed. Regenerate contracts.')
        if output.read_text()!=content: raise SystemExit('Native signatures changed. Run python3 scripts/generate-native-contracts.py')
    else:
        output.write_text(content)
        target.write_text(ts)
    print(f'Verified {len(json.loads(content))} registered native command signatures.')
