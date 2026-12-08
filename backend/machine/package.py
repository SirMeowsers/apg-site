"""Write the Windows companion as a reproducible ZIP using only release files."""
import io
from pathlib import Path
import sys
import zipfile

FILES = ('Setup APG Front Desk.cmd', 'Quick Start.txt', 'install.ps1', 'apg_local.py')


def package():
    root = Path(__file__).resolve().parent
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w') as archive:
        for name in FILES:
            data = (root / name).read_bytes().replace(b'\r\n', b'\n')
            if not name.endswith('.py'):
                data = data.replace(b'\n', b'\r\n')
            entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 0
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return output.getvalue()


if __name__ == '__main__':
    if len(sys.argv) == 2:
        Path(sys.argv[1]).write_bytes(package())
    else:
        sys.stdout.buffer.write(package())
