# RapidInk

Customizable bullet journal PDF generator for e-ink devices. Create personalized planners with monthly, weekly, and daily pages, habit trackers, collections, and more. Optimized for reMarkable, Supernote, and Kindle Scribe. 100% client-side - no server required.

## Features

- **Device Optimized** - Presets for reMarkable Paper Pro, Supernote, Kindle Scribe, and more
- **Flexible Layouts** - Monthly timelines, weekly spreads, daily pages with multiple layout options
- **Full Year or by Month** - Generate a full year from any start month, or smaller 1 or 3 month planners
- **Habit Tracking** - Built-in monthly habit tracker with customizable habits
- **Custom Codes** - Define recurring events/tasks (e.g., G=Garbage, H=Hannah) with weekly/biweekly schedules that auto-populate on timeline, weekly, and daily pages
- **Collections** - Create custom collections with various templates (dot grid, lined, checklist, blank) or import PDF templates
- **Future Log** - Plan ahead with quarterly future log pages
- **Holiday Support** - Automatically includes holidays for your country/region
- **iCal Import** - Import events from calendar files
- **Fully Configurable** - Customize fonts, colors, dot spacing, date formats, and more
- **Config Embedding** - Your settings are saved in the PDF for easy re-import and editing
- **Template Upgrade** - Import annotated PDFs from your device and preserve handwriting when regenerating with new settings
- **Privacy First** - Everything runs in your browser, nothing is uploaded

## Getting Started

### Online

Visit the hosted version at [rapidink.miclip.io](https://rapidink.miclip.io)

### Local Development

```bash
# Install dependencies
npm install

# Start development server
npm run dev

# Run tests
npm test

# Build for production
npm run build
```

## Supported Devices

Devices marked with a checkbox have been tested.

- [x] reMarkable Paper Pro
- [ ] reMarkable Paper Pro Move
- [ ] reMarkable 2
- [ ] reMarkable 1
- [ ] Supernote A5X / A6X
- [ ] Kindle Scribe
- [ ] Custom dimensions

## Tech Stack

- [SvelteKit](https://kit.svelte.dev/) - Web framework
- [pdf-lib](https://pdf-lib.js.org/) - PDF generation
- [Day.js](https://day-js.dev/) - Date manipulation
- [date-holidays](https://github.com/commenthol/date-holidays) - Holiday data

## See Also

Looking for a traditional planner instead of bullet journal style? Check out [ReCalendarJS](https://github.com/nicolaracco/recalendarjs) - an excellent customizable calendar generator for e-ink devices with classic planner layouts.

## License

This project is licensed under the Creative Commons Attribution-NonCommercial 4.0 International License. See [LICENSE](LICENSE) for details.

You are free to use, share, and adapt this work for non-commercial purposes with attribution.
