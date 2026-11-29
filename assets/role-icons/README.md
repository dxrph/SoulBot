# Icone dei ruoli

Ogni icona e' un PNG 256x256 (sotto 256 KB) salvato come testo base64 (`<chiave>.png.b64`), perche'
gli strumenti di pubblicazione accettano solo testo. `mapping.json` elenca ruolo, personaggio, fonte e
`sha256` del PNG decodificato: il bot controlla l'hash prima di caricare. Si applicano con `/icone-ruoli`.

Per rigenerare un file: `base64 -w0 owner.png > owner.png.b64`.
