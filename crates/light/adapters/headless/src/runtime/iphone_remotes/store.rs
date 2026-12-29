//! No phone credential travels with a show. Keep the TLS identity in a private file
//! in the installation directory. Only digests of the random phone tokens go to disk.
use super::{ApiError, IPhoneRemoteDevice, Uuid};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, crypto::ring, pki_types::PrivatePkcs8KeyDer},
};

#[derive(Serialize, Deserialize)]
pub(super) struct Identity {
    desk_id: Uuid,
    certificate: Vec<u8>,
    key: Vec<u8>,
    pub devices: Vec<Credential>,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Credential {
    pub device: IPhoneRemoteDevice,
    pub token_hash: [u8; 32],
}

impl Identity {
    pub fn load(path: &Path, desk_id: Uuid) -> Result<Option<Self>, ApiError> {
        if !path.try_exists().map_err(ApiError::io)? {
            return Ok(None);
        }
        let metadata = path.symlink_metadata().map_err(ApiError::io)?;
        let invalid = || {
            ApiError::unavailable(
                "Cannot use the saved iPhone connections. Check the private iphone-remotes.json file in the desk data folder.",
            )
        };
        if !metadata.is_file() || metadata.len() > 128 * 1024 {
            return Err(invalid());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o077 != 0 {
                return Err(invalid());
            }
        }
        let bytes = std::fs::read(path).map_err(ApiError::io)?;
        let saved: Self = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if saved.desk_id != desk_id {
            return Err(invalid());
        }
        Ok(Some(saved))
    }

    pub fn create(desk_id: Uuid) -> Result<Self, ApiError> {
        let issued = rcgen::generate_simple_self_signed(vec!["tosklight.local".to_owned()])
            .map_err(|_| ApiError::unavailable("Cannot issue the iPhone remote certificate."))?;
        Ok(Self {
            desk_id,
            certificate: issued.cert.der().to_vec(),
            key: issued.key_pair.serialize_der(),
            devices: Vec::new(),
        })
    }

    pub fn acceptor(&self) -> Result<TlsAcceptor, ApiError> {
        let key = PrivatePkcs8KeyDer::from(self.key.clone());
        let config = ServerConfig::builder_with_provider(ring::default_provider().into())
            .with_protocol_versions(&[&tokio_rustls::rustls::version::TLS13])
            .and_then(|builder| {
                builder
                    .with_no_client_auth()
                    .with_single_cert(vec![self.certificate.clone().into()], key.into())
            })
            .map_err(|_| {
                ApiError::unavailable("Check the saved iPhone remote certificate and key.")
            })?;
        Ok(TlsAcceptor::from(std::sync::Arc::new(config)))
    }

    pub fn fingerprint(&self) -> String {
        format!("{:x}", Sha256::digest(&self.certificate))
    }

    pub fn save(&self, path: &Path) -> Result<(), ApiError> {
        let directory = path
            .parent()
            .ok_or_else(|| ApiError::internal("Missing desk data directory"))?;
        // NamedTempFile creates a private file (0600 on Unix) and replaces atomically,
        // including on Windows. The previous file survives a failed write.
        let mut file = tempfile::NamedTempFile::new_in(directory).map_err(ApiError::io)?;
        serde_json::to_writer(file.as_file_mut(), self).map_err(|_| {
            ApiError::unavailable("Cannot save iPhone connections. Check desk storage.")
        })?;
        file.as_file().sync_all().map_err(ApiError::io)?;
        file.persist(path)
            .map_err(|error| ApiError::io(error.error))?;
        Ok(())
    }
}
