use atlas_setup::{append, package, stem, Payload};
use std::{env, fs, io, path::PathBuf};

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1).map(PathBuf::from);
    let stage = args.next().expect("missing staging folder");
    let shell = fs::read(args.next().expect("missing setup shell"))?;
    let out = args.next().expect("missing release folder");
    let zip = package(&stage)?;
    let image = append(&shell, &zip);
    Payload::verify(&image)?;
    fs::write(out.join(format!("{}-portable.zip", stem())), &zip)?;
    fs::write(out.join(format!("{}-setup.exe", stem())), &image)?;
    println!("Shell: {} bytes; payload: {} bytes", shell.len(), zip.len());
    Ok(())
}
