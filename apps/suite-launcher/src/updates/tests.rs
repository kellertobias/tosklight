use super::*;
use std::path::PathBuf;

#[test]
fn launcher_and_products_advance_independently_and_never_downgrade() {
    for (launcher, apps, expected) in [
        ("1.9.9", "1.10.0", (true, false)),
        ("1.10.0", "1.9.9", (false, true)),
        ("1.9.9", "1.9.9", (true, true)),
        ("2.0.0", "2.0.0", (false, false)),
    ] {
        let result = available(Version::new(1, 10, 0), Some(launcher), Some(apps));
        assert_eq!((result.launcher, result.products), expected);
    }
}

#[test]
fn requires_one_trusted_stable_download_for_this_machine() {
    let name = "tosklight-bundle-windows_amd64.zip";
    let release = serde_json::json!({
        "tag_name":"v1.2.3", "prerelease":false, "draft":false,
        "assets":[{"name":name, "size":12345, "browser_download_url":format!("{DOWNLOAD}/v1.2.3/{name}"),
        "digest":format!("sha256:{}", "a".repeat(64))}]
    });
    let select = |json| {
        serde_json::from_value::<Release>(json)
            .unwrap()
            .select(name)
    };
    assert!(select(release.clone()).is_ok());
    for (field, invalid) in [
        ("/draft", true.into()),
        ("/prerelease", true.into()),
        ("/tag_name", "v1.2.3-beta".into()),
        ("/assets/0/digest", serde_json::Value::Null),
        ("/assets/0/size", 0.into()),
        ("/assets/0/name", "tosklight-bundle-linux_arm64.zip".into()),
        (
            "/assets/0/browser_download_url",
            "https://example.com/launcher".into(),
        ),
        (
            "/assets",
            serde_json::json!([release["assets"][0], release["assets"][0]]),
        ),
    ] {
        let mut bad = release.clone();
        *bad.pointer_mut(field).unwrap() = invalid;
        assert!(select(bad).is_err(), "{field}");
    }
    let digest = format!("sha256:{:x}", Sha256::digest(b"abc"));
    assert!(verify(3, Sha256::new_with_prefix(b"abc"), 3, Some(&digest)).is_ok());
    assert!(verify(3, Sha256::new_with_prefix(b"abc"), 4, Some(&digest)).is_err());
    assert!(verify(3, Sha256::new_with_prefix(b"bad"), 3, Some(&digest)).is_err());
}

#[test]
fn extracts_only_the_expected_launcher() -> io::Result<()> {
    let dir = tempfile::tempdir_in(env!("OUT_DIR"))?;
    let file = tempfile::tempfile_in(dir.path())?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("../show", options)?;
    zip.write_all(b"ignored")?;
    zip.start_file(
        format!("bundle/ToskLight Launcher{}", std::env::consts::EXE_SUFFIX),
        options,
    )?;
    zip.write_all(b"test")?;
    let file = zip.finish()?;
    let output = dir.path().join("launcher");
    assert!(extract(file.try_clone()?, "wrong.zip", &output).is_err());
    extract(file, "bundle.zip", &output).unwrap();
    assert_eq!(fs::read(output)?, b"test");
    Ok(())
}

#[test]
fn replace_running_copy_and_recover_from_a_failed_restart() -> io::Result<()> {
    let exe = std::env::current_exe()?.canonicalize()?;
    let name = format!("test launcher{}", std::env::consts::EXE_SUFFIX);
    let out = PathBuf::from(env!("OUT_DIR")).canonicalize()?;
    // Only the disposable subprocess can enter the replacement path.
    if exe.file_name() == Some(name.as_ref()) && exe.parent().and_then(Path::parent) == Some(&out) {
        let root = exe.parent().unwrap();
        let staged = root.join("new");
        let fail = root.join("fail").exists();
        if fail {
            fs::write(&staged, "broken")?;
        } else {
            fs::copy(&exe, &staged)?;
        }
        let result = install(&exe, &staged, || {
            if Command::new(&exe).arg("--list").output()?.status.success() {
                Ok(())
            } else {
                Err(io::Error::other("restart failed"))
            }
        });
        if fail {
            assert!(result.unwrap_err().contains("restored"));
        } else {
            result.unwrap();
        }
        fs::write(root.join("tested"), "ok")?;
        return Ok(());
    }
    for fail in [true, false] {
        let dir = tempfile::tempdir_in(&out)?;
        let copy = dir.path().join(&name);
        fs::copy(&exe, &copy)?;
        if fail {
            fs::write(dir.path().join("fail"), "")?;
        }
        assert!(
            Command::new(&copy)
                .args([
                    "--exact",
                    "updates::tests::replace_running_copy_and_recover_from_a_failed_restart"
                ])
                .status()?
                .success()
        );
        assert!(dir.path().join("tested").exists());
        assert!(Command::new(&copy).arg("--list").output()?.status.success());
    }
    Ok(())
}
