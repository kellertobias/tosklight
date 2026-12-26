use super::*;

impl DynamicsService {
    pub fn stop_preview(
        &self,
        context: &ActionContext,
        token: Uuid,
        ports: &dyn DynamicsPorts,
    ) -> Result<bool, ActionError> {
        ports.authorize(context)?;
        self.programmers
            .stop_editor_preview(identity(context)?.session, token);
        Ok(false)
    }

    /// Preview uses the stored target or the current ordered selection. No selection
    /// leaves the editor's virtual grid running without selecting or starting the rig.
    pub fn preview(
        &self,
        context: &ActionContext,
        dynamic_id: Uuid,
        token: Uuid,
        start: bool,
        ports: &dyn DynamicsPorts,
    ) -> Result<bool, ActionError> {
        ports.authorize(context)?;
        let session = identity(context)?.session;
        let snapshot = ports.snapshot();
        let result = (|| {
            let definition = helpers::definition(&snapshot, dynamic_id)?;
            if definition.required_programming_contract() > ports.supported_programming_contract() {
                return Err(ActionError::new(
                    ActionErrorKind::Invalid,
                    "This Dynamic requires a programming contract that is not active on this desk",
                ));
            }
            if self
                .programmers
                .capture_mode(session)
                .is_none_or(|mode| mode.blind || mode.preview)
                || helpers::nothing_to_target(
                    &self.programmers,
                    session,
                    &snapshot,
                    dynamic_id,
                    &[],
                )?
            {
                return Ok(false);
            }
            let (targets, _) =
                helpers::resolve_targets(&self.programmers, session, &snapshot, definition, &[])?;
            Ok(self
                .programmers
                .update_editor_preview(session, token, definition, targets, start))
        })();
        if !matches!(result, Ok(true)) {
            self.programmers.stop_editor_preview(session, token);
        }
        result
    }
}
