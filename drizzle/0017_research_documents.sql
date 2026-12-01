-- Adds the "document" asset kind to researchAssets (additive enum change).
ALTER TABLE `researchAssets` MODIFY `kind` ENUM('image','video','link','document') NOT NULL;
