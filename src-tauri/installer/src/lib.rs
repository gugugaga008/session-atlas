use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Cursor, Read, Write},
    path::Path,
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

pub mod files;

pub const VERSION: &str = env!("ATLAS_VERSION");
pub const APP: &str = "SessionAtlas.exe";
pub const OLD_APP: &str = "session-atlas.exe";
pub const UNINSTALL: &str = "Uninstall.exe";
pub const MANIFEST: &str = include_str!("../files.txt");
pub const MAX_IMAGE: u64 = 256 * 1024 * 1024;
const MAGIC: &[u8; 8] = b"SATLAS01";
const FOOTER: usize = 8 + 8 + 32;

pub fn stem() -> String {
    format!("SessionAtlas-v{VERSION}-windows-amd64")
}

fn corrupt() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

pub fn package(directory: &Path) -> io::Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for name in MANIFEST.lines() {
        let path = directory.join(name);
        files::check_links(&path)?;
        let mut source = fs::File::open(path)?;
        zip.start_file(
            format!("{}/{name}", stem()),
            SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated)
                .compression_level(Some(9)),
        )?;
        io::copy(&mut source, &mut zip)?;
    }
    Ok(zip.finish()?.into_inner())
}

pub fn append(shell: &[u8], payload: &[u8]) -> Vec<u8> {
    let mut image = Vec::with_capacity(shell.len() + payload.len() + FOOTER);
    image.extend_from_slice(shell);
    image.extend_from_slice(payload);
    image.extend_from_slice(MAGIC);
    image.extend_from_slice(&(payload.len() as u64).to_le_bytes());
    image.extend_from_slice(&Sha256::digest(payload));
    image
}

pub struct Payload<'image> {
    pub shell: &'image [u8],
    zip: ZipArchive<Cursor<&'image [u8]>>,
}

impl<'image> Payload<'image> {
    pub fn verify(image: &'image [u8]) -> io::Result<Self> {
        let end = image.len().checked_sub(FOOTER).ok_or_else(corrupt)?;
        let footer = &image[end..];
        if &footer[..8] != MAGIC || !image.starts_with(b"MZ") || image.len() as u64 > MAX_IMAGE {
            return Err(corrupt());
        }
        let length = u64::from_le_bytes(footer[8..16].try_into().unwrap());
        if length >= end as u64 {
            return Err(corrupt());
        }
        let (shell, payload) = image[..end].split_at(end - length as usize);
        if Sha256::digest(payload)[..] != footer[16..] || !payload.starts_with(b"PK\x03\x04") {
            return Err(corrupt());
        }
        let mut zip = ZipArchive::new(Cursor::new(payload))?;
        if zip.len() != MANIFEST.lines().count() || zip.offset() != 0 {
            return Err(corrupt());
        }
        let mut total = 0u64;
        for (index, name) in MANIFEST.lines().enumerate() {
            let entry = zip.by_index(index)?;
            total = total.checked_add(entry.size()).ok_or_else(corrupt)?;
            if entry.name_raw() != format!("{}/{name}", stem()).as_bytes()
                || !entry.is_file()
                || entry.is_symlink()
                || entry.size() == 0
                || total > MAX_IMAGE
            {
                return Err(corrupt());
            }
        }
        Ok(Self { shell, zip })
    }

    pub fn extract(&mut self, stage: &Path, mut progress: impl FnMut(u8)) -> io::Result<()> {
        for (index, name) in MANIFEST.lines().enumerate() {
            let entry = self.zip.by_index(index)?;
            let size = entry.size();
            let path = stage.join(name);
            fs::create_dir_all(path.parent().unwrap())?;
            let mut output = fs::File::create_new(path)?;
            if io::copy(&mut entry.take(size + 1), &mut output)? != size {
                return Err(corrupt());
            }
            progress(40 + ((index + 1) * 42 / self.zip.len()) as u8);
        }
        fs::File::create_new(stage.join(UNINSTALL))?.write_all(self.shell)
    }
}
