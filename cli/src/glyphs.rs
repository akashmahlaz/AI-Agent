//! The characters big letters are cut from. A cell holds 2 dots across and,
//! by what the terminal can draw, 4, 3 or 2 down. Bit 0 is the top left dot,
//! bit 1 the top right one, and so on down the rows.

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Dots {
    /// 2 × 4, Unicode 16: exactly as designed.
    Octants,
    /// 2 × 3, Unicode 13.
    Sextants,
    /// 2 × 2, in every font.
    Quadrants,
}

/// Every 2 × 4 pattern in order (the first, the empty one, stands as a dot).
const OCTANTS: &str = "\
    ·𜺨𜺫🮂𜴀▘𜴁𜴂𜴃𜴄▝𜴅𜴆𜴇𜴈▀𜴉𜴊𜴋𜴌🯦𜴍𜴎𜴏𜴐𜴑𜴒𜴓𜴔𜴕𜴖𜴗\
    𜴘𜴙𜴚𜴛𜴜𜴝𜴞𜴟🯧𜴠𜴡𜴢𜴣𜴤𜴥𜴦𜴧𜴨𜴩𜴪𜴫𜴬𜴭𜴮𜴯𜴰𜴱𜴲𜴳𜴴𜴵🮅\
    𜺣𜴶𜴷𜴸𜴹𜴺𜴻𜴼𜴽𜴾𜴿𜵀𜵁𜵂𜵃𜵄▖𜵅𜵆𜵇𜵈▌𜵉𜵊𜵋𜵌▞𜵍𜵎𜵏𜵐▛\
    𜵑𜵒𜵓𜵔𜵕𜵖𜵗𜵘𜵙𜵚𜵛𜵜𜵝𜵞𜵟𜵠𜵡𜵢𜵣𜵤𜵥𜵦𜵧𜵨𜵩𜵪𜵫𜵬𜵭𜵮𜵯𜵰\
    𜺠𜵱𜵲𜵳𜵴𜵵𜵶𜵷𜵸𜵹𜵺𜵻𜵼𜵽𜵾𜵿𜶀𜶁𜶂𜶃𜶄𜶅𜶆𜶇𜶈𜶉𜶊𜶋𜶌𜶍𜶎𜶏\
    ▗𜶐𜶑𜶒𜶓▚𜶔𜶕𜶖𜶗▐𜶘𜶙𜶚𜶛▜𜶜𜶝𜶞𜶟𜶠𜶡𜶢𜶣𜶤𜶥𜶦𜶧𜶨𜶩𜶪𜶫\
    ▂𜶬𜶭𜶮𜶯𜶰𜶱𜶲𜶳𜶴𜶵𜶶𜶷𜶸𜶹𜶺𜶻𜶼𜶽𜶾𜶿𜷀𜷁𜷂𜷃𜷄𜷅𜷆𜷇𜷈𜷉𜷊\
    𜷋𜷌𜷍𜷎𜷏𜷐𜷑𜷒𜷓𜷔𜷕𜷖𜷗𜷘𜷙𜷚▄𜷛𜷜𜷝𜷞▙𜷟𜷠𜷡𜷢▟𜷣▆𜷤𜷥█";

const QUADRANTS: [char; 16] = [' ', '▘', '▝', '▀', '▖', '▌', '▞', '▛', '▗', '▚', '▐', '▜', '▄', '▙', '▟', '█'];

impl Dots {
    /// Dots down a cell.
    pub fn down(self) -> usize {
        match self {
            Dots::Octants => 4,
            Dots::Sextants => 3,
            Dots::Quadrants => 2,
        }
    }

    /// How much of a dot must be ink. Bigger dots would lose thin strokes at
    /// the design's own measure.
    pub fn least(self) -> f32 {
        match self {
            Dots::Octants => 0.43,
            Dots::Sextants => 0.40,
            Dots::Quadrants => 0.34,
        }
    }

    pub fn glyph(self, bits: u8) -> char {
        static TABLE: std::sync::LazyLock<Vec<char>> = std::sync::LazyLock::new(|| OCTANTS.chars().collect());
        match (self, bits) {
            (_, 0) => ' ',
            (Dots::Octants, b) => TABLE.get(b as usize).copied().unwrap_or('█'),
            (Dots::Quadrants, b) => QUADRANTS[(b & 15) as usize],
            (Dots::Sextants, 21) => '▌',
            (Dots::Sextants, 42) => '▐',
            (Dots::Sextants, 63..) => '█',
            // The block skips the two halves and the full one, which were
            // already there.
            (Dots::Sextants, b) => char::from_u32(0x1FB00 + u32::from(b) - 1 - u32::from(b > 21) - u32::from(b > 42)).unwrap_or('█'),
        }
    }
}
