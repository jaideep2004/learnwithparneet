(() => {
  'use strict';

  // Feature-detect native Popover API and load polyfill only when missing
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
  }

  const siteHeader = document.getElementById('site-header');
  const topBar = siteHeader?.querySelector('.top-bar');
  const headerInner = siteHeader?.querySelector('.header-inner');
  const siteMenu = document.getElementById('site-menu');
  const menuButton = siteHeader?.querySelector('.menu-button');
  const scrollSentinel = document.querySelector('.scroll-sentinel');

  // Keep sticky header shadow & smart mobile sticky offset (scrolls top utility bar off on narrow screens)
  if (siteHeader) {
    const syncStickyTop = () => {
      if (!topBar || window.innerWidth >= 900) {
        siteHeader.style.removeProperty('--sticky-header-top');
        return;
      }
      siteHeader.style.setProperty('--sticky-header-top', `${-topBar.offsetHeight}px`);
    };

    syncStickyTop();
    if (topBar && 'ResizeObserver' in window) {
      new ResizeObserver(syncStickyTop).observe(topBar);
    }
    window.addEventListener('resize', syncStickyTop, { passive: true });

    if (scrollSentinel && 'IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          siteHeader.classList.toggle('is-scrolled', !entries[0].isIntersecting);
        },
        { threshold: 0 }
      ).observe(scrollSentinel);
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Adaptive Single-Tree Navigation (Slide-in drawer on narrow, inline when wide)
  // ---------------------------------------------------------------------------
  if (siteHeader && headerInner && siteMenu) {
    let lastCollapsedWidth = -1;
    let rafMeasureClear = 0;

    const syncExpandedAttr = (isOpen) => {
      if (!menuButton) return;
      menuButton.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      menuButton.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
    };

    const measureAndSyncNav = () => {
      const currentWidth = headerInner.clientWidth;
      const currentlyWide = siteHeader.classList.contains('is-wide');

      // While collapsed, only remeasure when available width grows
      if (!currentlyWide && currentWidth <= lastCollapsedWidth) {
        return;
      }

      let wasOpen = false;
      if (!currentlyWide) {
        try {
          wasOpen = siteMenu.matches(':popover-open');
        } catch {
          wasOpen = siteMenu.classList.contains(':popover-open');
        }
      }

      siteHeader.classList.add('is-measuring');

      // Temporarily test inline wide fit
      siteHeader.classList.add('is-wide');
      siteMenu.removeAttribute('popover');

      const fitsInline = headerInner.scrollWidth <= headerInner.clientWidth;

      if (fitsInline) {
        lastCollapsedWidth = -1;
        syncExpandedAttr(false);
      } else {
        siteHeader.classList.remove('is-wide');
        siteMenu.setAttribute('popover', 'auto');
        lastCollapsedWidth = currentWidth;

        if (wasOpen && typeof siteMenu.showPopover === 'function') {
          try {
            siteMenu.showPopover();
            syncExpandedAttr(true);
          } catch {
            syncExpandedAttr(false);
          }
        } else {
          syncExpandedAttr(false);
        }
      }

      cancelAnimationFrame(rafMeasureClear);
      rafMeasureClear = requestAnimationFrame(() => {
        siteHeader.classList.remove('is-measuring');
      });
    };

    measureAndSyncNav();

    if ('ResizeObserver' in window) {
      const navObserver = new ResizeObserver(() => {
        measureAndSyncNav();
      });
      navObserver.observe(headerInner);
      navObserver.observe(siteMenu);
    } else {
      window.addEventListener('resize', measureAndSyncNav, { passive: true });
    }

    if (document.fonts?.ready) {
      document.fonts.ready.then(measureAndSyncNav).catch(() => {});
    }

    // Sync menu button animated bars & aria-expanded with popover toggle events
    siteMenu.addEventListener('toggle', (event) => {
      syncExpandedAttr(event.newState === 'open');
    });

    // Close collapsed drawer smoothly after clicking an in-page link
    siteMenu.addEventListener('click', (event) => {
      const link = event.target.closest('a[href*="#"]');
      if (!link || siteHeader.classList.contains('is-wide')) return;
      if (typeof siteMenu.hidePopover === 'function') {
        try {
          siteMenu.hidePopover();
        } catch {
          // Safe no-op if already closed
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Scroll Reveal Fallback (only when view() timeline is unsupported)
  // ---------------------------------------------------------------------------
  const revealItems = Array.from(document.querySelectorAll('[data-reveal]'));
  const supportsViewTimeline =
    window.CSS?.supports?.('(animation-timeline: view()) and (animation-range: entry)') ?? false;
  const prefersMotion = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;

  if (!supportsViewTimeline && prefersMotion && 'IntersectionObserver' in window && revealItems.length) {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      },
      {
        threshold: 0.12,
        rootMargin: '0px 0px -24px 0px',
      }
    );

    for (const el of revealItems) {
      el.classList.add('reveal-pending');
      revealObserver.observe(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Testimonial Auto-Slider Carousel (WCAG 2.2.2 Pause, Stop, Hide compliant)
  // ---------------------------------------------------------------------------
  const carousel = document.querySelector('.testimonials-carousel');
  const track = document.getElementById('testimonials-track');
  const prevBtn = carousel?.querySelector('.carousel-btn--prev');
  const nextBtn = carousel?.querySelector('.carousel-btn--next');
  const toggleBtn = carousel?.querySelector('.carousel-toggle');
  const dotsWrap = carousel?.querySelector('.carousel-dots');

  if (carousel && track && toggleBtn && dotsWrap) {
    const slides = Array.from(track.children);
    let userPaused = !prefersMotion;
    let isHoveredOrFocused = false;
    let activePage = 0;
    let totalPages = 1;
    let timerId = 0;
    let scrollRaf = 0;

    const getVisibleCount = () => {
      if (window.innerWidth >= 920) return 3;
      if (window.innerWidth >= 640) return 2;
      return 1;
    };

    const getStepWidth = () => {
      if (!slides[0]) return track.clientWidth;
      const gap = parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap) || 0;
      return slides[0].getBoundingClientRect().width + gap;
    };

    const renderDots = () => {
      const visible = getVisibleCount();
      totalPages = Math.max(1, slides.length - visible + 1);
      if (activePage >= totalPages) activePage = totalPages - 1;

      dotsWrap.replaceChildren(
        ...Array.from({ length: totalPages }, (_, index) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'carousel-dot';
          dot.setAttribute('aria-label', `Show testimonial slide ${index + 1} of ${totalPages}`);
          if (index === activePage) dot.setAttribute('aria-current', 'true');
          dot.addEventListener('click', () => goToPage(index));
          return dot;
        })
      );
    };

    const updateActiveDot = () => {
      const dots = dotsWrap.querySelectorAll('.carousel-dot');
      dots.forEach((dot, idx) => {
        if (idx === activePage) dot.setAttribute('aria-current', 'true');
        else dot.removeAttribute('aria-current');
      });
    };

    const goToPage = (pageIndex) => {
      activePage = ((pageIndex % totalPages) + totalPages) % totalPages;
      const left = activePage * getStepWidth();
      track.scrollTo({ left, behavior: prefersMotion ? 'smooth' : 'auto' });
      updateActiveDot();
    };

    const syncToggleButton = () => {
      // Do not combine aria-pressed with changing Pause/Play text (WCAG / Motion guide)
      toggleBtn.textContent = userPaused ? 'Play' : 'Pause';
      toggleBtn.setAttribute('aria-label', userPaused ? 'Play testimonial slider' : 'Pause testimonial slider');
    };

    const stopTimer = () => {
      clearInterval(timerId);
      timerId = 0;
    };

    const startTimer = () => {
      stopTimer();
      if (userPaused || isHoveredOrFocused || totalPages <= 1) return;
      timerId = window.setInterval(() => {
        goToPage(activePage + 1);
      }, 4200);
    };

    renderDots();
    syncToggleButton();
    startTimer();

    prevBtn?.addEventListener('click', () => {
      goToPage(activePage - 1);
      startTimer();
    });

    nextBtn?.addEventListener('click', () => {
      goToPage(activePage + 1);
      startTimer();
    });

    toggleBtn.addEventListener('click', () => {
      userPaused = !userPaused;
      syncToggleButton();
      if (userPaused) stopTimer();
      else startTimer();
    });

    carousel.addEventListener('mouseenter', () => {
      isHoveredOrFocused = true;
      stopTimer();
    });

    carousel.addEventListener('mouseleave', () => {
      isHoveredOrFocused = false;
      startTimer();
    });

    carousel.addEventListener('focusin', () => {
      isHoveredOrFocused = true;
      stopTimer();
    });

    carousel.addEventListener('focusout', (event) => {
      if (!carousel.contains(event.relatedTarget)) {
        isHoveredOrFocused = false;
        startTimer();
      }
    });

    track.addEventListener(
      'scroll',
      () => {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = requestAnimationFrame(() => {
          const step = getStepWidth();
          if (step > 0) {
            const idx = Math.round(track.scrollLeft / step);
            if (idx !== activePage && idx >= 0 && idx < totalPages) {
              activePage = idx;
              updateActiveDot();
            }
          }
        });
      },
      { passive: true }
    );

    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        renderDots();
        startTimer();
      }).observe(track);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Class Program Details Modal (<dialog>) on Homepage
  // ---------------------------------------------------------------------------
  const programDialog = document.getElementById('program-dialog');
  const dialogEyebrow = document.getElementById('program-dialog-eyebrow');
  const dialogTitle = document.getElementById('program-dialog-title');
  const dialogSummary = document.getElementById('program-dialog-summary');
  const dialogPoints = document.getElementById('program-dialog-points');
  const dialogCta = document.getElementById('program-dialog-cta');

  const PROGRAMS = {
    'classes-1-10': {
      eyebrow: 'Foundation Program',
      title: 'Classes 1st to 10th – All Subjects',
      summary:
        'Strong academic fundamentals across Mathematics, Science, English, Social Studies, and school boards with personal attention for every learner.',
      points: [
        'Concept-first explanations tailored to the student’s pace',
        'Regular homework support, worksheets, and chapter tests',
        'Dedicated doubt-clearing sessions before school exams',
        'Available offline in Patiala and live online worldwide',
      ],
    },
    'classes-11-12': {
      eyebrow: 'Senior Secondary Specialization',
      title: 'Classes 11th & 12th – Commerce',
      summary:
        'Focused Commerce coaching led by Parneet Kaur (B.Com) designed to master numerical accuracy, conceptual clarity, and board-exam confidence.',
      points: [
        'In-depth coverage of Accountancy, Business Studies, and Economics',
        'Step-by-step practice on ledger entries, balance sheets, and case studies',
        'Weekly tests and past-paper practice for board readiness',
        'Small batches with personal feedback and one-on-one doubt support',
      ],
    },
    'tuition-modes': {
      eyebrow: 'Local & Global Learning',
      title: 'Online and Offline Tuition',
      summary:
        'Flexible learning built for both local students in Patiala, Punjab and national or international students connecting remotely.',
      points: [
        'In-person classroom batches in Patiala, Punjab',
        'Live interactive online sessions for India and international time zones',
        'Structured study schedules with regular parent progress updates',
        'Consistent personal mentoring regardless of learning mode',
      ],
    },
  };

  if (programDialog && dialogTitle && dialogSummary && dialogPoints) {
    document.querySelectorAll('.class-card-btn[data-program]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const program = PROGRAMS[btn.dataset.program];
        if (!program) return;

        if (dialogEyebrow) dialogEyebrow.textContent = program.eyebrow;
        dialogTitle.textContent = program.title;
        dialogSummary.textContent = program.summary;

        dialogPoints.replaceChildren(
          ...program.points.map((point) => {
            const li = document.createElement('li');
            li.textContent = point;
            return li;
          })
        );

        if (typeof programDialog.showModal === 'function') {
          programDialog.showModal();
        }
      });
    });

    programDialog.addEventListener('click', (event) => {
      if (event.target === programDialog) {
        programDialog.close('dismiss');
      }
    });

    dialogCta?.addEventListener('click', () => {
      programDialog.close('enquire');
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Accessible Admission Enquiry Form (contact.html)
  // ---------------------------------------------------------------------------
  const enquiryForm = document.getElementById('enquiry-form');
  const enquiryStatus = document.getElementById('enquiry-status');

  if (enquiryForm && enquiryStatus) {
    const fields = Array.from(
      enquiryForm.querySelectorAll('input[required], select[required], textarea[required]')
    );

    const getErrorEl = (field) => {
      const errorId = field.getAttribute('aria-describedby');
      return errorId ? document.getElementById(errorId) : null;
    };

    const getErrorMessage = (field) => {
      if (field.validity.valueMissing) {
        if (field.tagName === 'SELECT') return 'Please choose a class or program.';
        return 'This field is required.';
      }
      if (field.validity.tooShort) {
        return `Please enter at least ${field.minLength} characters.`;
      }
      if (field.validity.patternMismatch && field.type === 'tel') {
        return 'Please enter a valid phone or WhatsApp number.';
      }
      return field.validationMessage || 'Please check this field.';
    };

    const validateField = (field) => {
      const errorEl = getErrorEl(field);
      const isValid = field.checkValidity();

      if (isValid) {
        field.removeAttribute('aria-invalid');
        if (errorEl) {
          errorEl.textContent = '';
          errorEl.hidden = true;
        }
      } else {
        field.setAttribute('aria-invalid', 'true');
        if (errorEl) {
          errorEl.textContent = getErrorMessage(field);
          errorEl.hidden = false;
        }
      }
      return isValid;
    };

    for (const field of fields) {
      if (field.type === 'radio') continue;
      let touched = false;

      field.addEventListener('blur', () => {
        if (field.value.trim().length > 0 || touched) {
          touched = true;
          validateField(field);
        }
      });

      field.addEventListener('input', () => {
        touched = true;
        if (field.hasAttribute('aria-invalid')) {
          validateField(field);
        }
      });

      if (field.tagName === 'SELECT') {
        field.addEventListener('change', () => {
          touched = true;
          validateField(field);
        });
      }
    }

    enquiryForm.addEventListener('submit', (event) => {
      event.preventDefault();

      // Honeypot bot guard
      const trap = enquiryForm.querySelector('#website-trap');
      if (trap && trap.value.trim() !== '') return;

      let firstInvalid = null;
      for (const field of fields) {
        if (field.type === 'radio') continue;
        if (!validateField(field) && !firstInvalid) {
          firstInvalid = field;
        }
      }

      if (firstInvalid) {
        firstInvalid.focus();
        return;
      }

      const data = new FormData(enquiryForm);
      const studentName = String(data.get('student_name') || '').trim();
      const phone = String(data.get('phone') || '').trim();
      const studentClass = String(data.get('student_class') || '').trim();
      const mode = String(data.get('preferred_mode') || 'Online').trim();
      const message = String(data.get('message') || '').trim();

      const summaryText =
        `Hello Learn with Parneet,\n` +
        `Student Name: ${studentName}\n` +
        `Phone / WhatsApp: ${phone}\n` +
        `Class: ${studentClass}\n` +
        `Preferred Mode: ${mode}\n` +
        `Message: ${message}`;

      const waUrl = `https://wa.me/919915384686?text=${encodeURIComponent(summaryText)}`;
      const mailUrl =
        `mailto:parneetvandal716@gmail.com?subject=${encodeURIComponent(`Admission Enquiry – ${studentName} (${studentClass})`)}` +
        `&body=${encodeURIComponent(summaryText)}`;

      const heading = document.createElement('h3');
      heading.textContent = `Thank you, ${studentName}! Your enquiry is ready.`;

      const note = document.createElement('p');
      note.textContent =
        `Send your details for ${studentClass} (${mode} tuition) directly via WhatsApp or Email below for the fastest response.`;

      const actions = document.createElement('div');
      actions.className = 'enquiry-status-actions';

      const waLink = document.createElement('a');
      waLink.href = waUrl;
      waLink.target = '_blank';
      waLink.rel = 'noopener noreferrer';
      waLink.className = 'btn btn-primary';
      waLink.textContent = 'Send via WhatsApp →';

      const mailLink = document.createElement('a');
      mailLink.href = mailUrl;
      mailLink.className = 'btn btn-secondary';
      mailLink.textContent = 'Send via Email';

      actions.append(waLink, mailLink);
      enquiryStatus.replaceChildren(heading, note, actions);
      enquiryStatus.hidden = false;
      enquiryStatus.scrollIntoView({ behavior: prefersMotion ? 'smooth' : 'auto', block: 'nearest' });
    });
  }
})();
