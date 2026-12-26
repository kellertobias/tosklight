//! The chooser is relocatable. Resolve only the known layout next to this
//! executable, independently of the working directory or the caller's PATH.
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Product {
    Control,
    Architect,
    Pixel,
}

#[derive(Serialize)]
pub(super) struct Entry {
    id: Product,
    name: &'static str,
    application: Option<PathBuf>,
}

pub(super) struct Suite {
    root: PathBuf,
    slug: &'static str,
    pub smoke: bool,
}

impl Product {
    pub fn name(self) -> &'static str {
        match self {
            Self::Control => "ToskLight Control",
            Self::Architect => "ToskLight Architect",
            Self::Pixel => "ToskLight Pixel",
        }
    }

    fn component(self) -> &'static str {
        match self {
            Self::Control => "desk",
            Self::Architect => "architect",
            Self::Pixel => "media",
        }
    }

    fn candidates(self, slug: &str) -> Vec<PathBuf> {
        let dir = format!("tosklight-{}-{slug}", self.component());
        if slug.starts_with("windows") {
            let name = match self {
                Self::Control => "ToskLight",
                _ => self.name(),
            };
            let exe = format!("{name}.exe");
            vec![Path::new(&dir).join(&exe), Path::new(name).join(&exe)]
        } else {
            let (exe, installed, portable) = match self {
                Self::Control => ("light-desktop", "tosklight/tosklight", "ToskLight.AppImage"),
                Self::Architect => (
                    "viz-editor",
                    "tosklight-architect/tosklight-architect",
                    "ToskLight Architect/tosklight-architect",
                ),
                Self::Pixel => (
                    dir.as_str(),
                    "tosklight-pixel/tosklight-pixel",
                    "ToskLight Pixel/tosklight-pixel",
                ),
            };
            vec![Path::new(&dir).join(exe), installed.into(), portable.into()]
        }
    }
}

impl Suite {
    pub fn current() -> std::io::Result<Self> {
        let mut root = std::env::current_exe()?;
        root.pop();
        let slug = if cfg!(windows) {
            "windows_amd64"
        } else if cfg!(target_arch = "aarch64") {
            "linux_arm64"
        } else {
            "linux_amd64"
        };
        Ok(Self {
            root,
            slug,
            smoke: std::env::args_os().any(|arg| arg == "--smoke-test"),
        })
    }

    pub fn product_version(&self) -> Option<String> {
        let version = std::fs::read_to_string(self.root.join("suite-version.txt")).ok()?;
        semver::Version::parse(version.trim())
            .ok()
            .map(|v| v.to_string())
    }

    pub fn asset(&self) -> String {
        format!("tosklight-bundle-{}.zip", self.slug)
    }

    fn application(&self, product: Product) -> Option<PathBuf> {
        product
            .candidates(self.slug)
            .iter()
            .map(|path| self.root.join(path))
            .find(|path| path.is_file())
    }

    pub fn entries(&self) -> Vec<Entry> {
        [Product::Control, Product::Architect, Product::Pixel]
            .into_iter()
            .map(|id| Entry {
                id,
                name: id.name(),
                application: self.application(id),
            })
            .collect()
    }

    pub fn command(&self, product: Product) -> Result<Command, String> {
        let executable = self.application(product).ok_or_else(|| {
            format!("{} is missing. Extract the complete ZIP and keep the launcher beside the application folders.", product.name())
        })?;
        let directory = executable
            .parent()
            .ok_or("Missing application directory.")?;
        let mut command = Command::new(&executable);
        command
            .current_dir(directory)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        Ok(command)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn catalog_targets_match_every_distribution_and_source_install() -> std::io::Result<()> {
        let scratch = PathBuf::from(env!("OUT_DIR")).join("Suite with spaces");
        for (i, (slug, paths)) in [
            (
                "windows_amd64",
                [
                    "tosklight-desk-windows_amd64/ToskLight.exe",
                    "tosklight-architect-windows_amd64/ToskLight Architect.exe",
                    "tosklight-media-windows_amd64/ToskLight Pixel.exe",
                ],
            ),
            (
                "windows_amd64",
                [
                    "ToskLight/ToskLight.exe",
                    "ToskLight Architect/ToskLight Architect.exe",
                    "ToskLight Pixel/ToskLight Pixel.exe",
                ],
            ),
            (
                "linux_amd64",
                [
                    "tosklight-desk-linux_amd64/light-desktop",
                    "tosklight-architect-linux_amd64/viz-editor",
                    "tosklight-media-linux_amd64/tosklight-media-linux_amd64",
                ],
            ),
            (
                "linux_arm64",
                [
                    "tosklight-desk-linux_arm64/light-desktop",
                    "tosklight-architect-linux_arm64/viz-editor",
                    "tosklight-media-linux_arm64/tosklight-media-linux_arm64",
                ],
            ),
            (
                "linux_arm64",
                [
                    "tosklight/tosklight",
                    "tosklight-architect/tosklight-architect",
                    "tosklight-pixel/tosklight-pixel",
                ],
            ),
            (
                "linux_amd64",
                [
                    "ToskLight.AppImage",
                    "ToskLight Architect/tosklight-architect",
                    "ToskLight Pixel/tosklight-pixel",
                ],
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let suite = Suite {
                root: scratch.join(i.to_string()),
                slug,
                smoke: true,
            };
            assert_eq!(suite.asset(), format!("tosklight-bundle-{slug}.zip"));
            for (product, relative) in [Product::Control, Product::Architect, Product::Pixel]
                .into_iter()
                .zip(paths)
            {
                let executable = suite.root.join(relative);
                let directory = executable.parent().expect("fixture path");
                fs::create_dir_all(directory)?;
                fs::write(&executable, "placeholder")?;
                let command = suite.command(product).expect("known product");
                assert_eq!(command.get_program(), executable);
                assert_eq!(command.get_current_dir(), Some(directory));
                fs::remove_file(executable)?;
                assert!(suite.command(product).is_err());
            }
        }
        fs::remove_dir_all(scratch)
    }
}
