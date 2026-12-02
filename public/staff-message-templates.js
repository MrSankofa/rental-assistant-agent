"use strict";

(function(root,factory){
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.StaffMessageTemplates = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this,()=>{
  const agentUrl =
    "https://rental-assistant-live-candidate-mucnnafpaa-ul.a.run.app/";

  const platforms = Object.freeze([
    "Zillow",
    "Facebook Marketplace",
    "Airbnb"
  ]);

  const entry = (
    id,platform,title,message,externalHandoff=false
  ) => Object.freeze({
    id,platform,title,message,externalHandoff
  });

  const templates = Object.freeze([
    entry(
      "zillow-detroit",
      "Zillow",
      "General inquiry - Detroit",
      `Hello! Thank you for your interest in our Virginia Park rental.

Just to clarify, this listing is for a private room within a shared residence, rather than an entire apartment. We have two room options, 2A and 2B.

What is your desired move-in date? I'd be happy to confirm availability, provide more information and arrange a showing.`
    ),
    entry(
      "zillow-dearborn",
      "Zillow",
      "General inquiry - Dearborn Heights",
      `Hello! Thank you for your interest in our Dearborn Heights rental.

The property is a three-bedroom, one-bathroom home. I'd be happy to answer your questions or arrange a showing.

What is your desired move-in date?`
    ),
    entry(
      "zillow-clarification",
      "Zillow",
      "Room versus apartment clarification",
      `Thank you for your interest! Just to clarify, our Virginia Park listings are for individual private bedrooms within a shared residence, not an entire apartment.

Are you interested in a private room, or are you looking for an entire apartment?`
    ),
    entry(
      "zillow-multiple",
      "Zillow",
      "Multiple rooms requested",
      `Thank you for sharing your rental preferences. We have two private room options, 2A and 2B. Room 2A is the smaller room.

Would you be interested in renting two separate private rooms within the shared residence? I'd be happy to confirm availability and discuss the options.`
    ),
    entry(
      "zillow-showing",
      "Zillow",
      "Showing request",
      `Thank you for your interest! I'd be happy to arrange a showing.

What days and times work best for you? I'll confirm a time based on availability.`
    ),
    entry(
      "zillow-agent",
      "Zillow",
      "Agent introduction",
      `Our Rental Assistant can help answer property questions and register your interest:

${agentUrl}

You're also welcome to continue messaging me here.`,
      true
    ),
    entry(
      "zillow-followup",
      "Zillow",
      "Inquiry follow-up",
      `Hello! I wanted to follow up on your recent rental inquiry.

Are you still interested in the property? I'd be happy to answer any questions or arrange a showing.`
    ),
    entry(
      "facebook-general",
      "Facebook Marketplace",
      "Is this still available?",
      `Hi! Thanks for reaching out. Which property are you interested in, Detroit or Dearborn Heights?

Also, when are you looking to move in? I'd be happy to confirm current availability.`
    ),
    entry(
      "facebook-detroit",
      "Facebook Marketplace",
      "Detroit room inquiry",
      `Hi! Thanks for your interest. The Detroit listing is for a private bedroom in a shared residence, not an entire apartment.

We have two room options, 2A and 2B. Would you like more information or a showing?`
    ),
    entry(
      "facebook-agent",
      "Facebook Marketplace",
      "Agent introduction",
      `You can learn more about our rentals and register your interest using our Rental Assistant:

${agentUrl}

You're welcome to continue messaging me here.`,
      true
    ),
    entry(
      "facebook-showing",
      "Facebook Marketplace",
      "Showing request",
      `I'd be happy to arrange a showing! Which property are you interested in, and what days and times work best for you?`
    ),
    entry(
      "facebook-followup",
      "Facebook Marketplace",
      "Inquiry follow-up",
      `Hi! Just checking whether you're still looking for a rental.

Let me know if you'd like more information or would like to arrange a showing.`
    ),
    entry(
      "airbnb-general",
      "Airbnb",
      "General booking inquiry",
      `Hello! Thank you for your interest in our listing.

I'd be happy to answer your questions. Could you confirm your intended check-in and check-out dates and the number of guests?`
    ),
    entry(
      "airbnb-room",
      "Airbnb",
      "Private room clarification",
      `Thank you for your interest! Just to clarify, this listing is for a private room within a shared residence rather than an entire apartment.

Please let me know if you have any questions about the accommodations.`
    ),
    entry(
      "airbnb-extended",
      "Airbnb",
      "Extended stay inquiry",
      `Thank you for considering our property for your extended stay.

What dates are you interested in? I'd be happy to review availability and discuss your questions here on Airbnb.`
    ),
    entry(
      "airbnb-followup",
      "Airbnb",
      "Booking follow-up",
      `Hello! I wanted to follow up on your inquiry.

Please let me know if you have any remaining questions about the listing or your intended stay. I'm happy to help.`
    )
  ]);

  function getTemplates(platform) {
    return templates.filter(
      template => template.platform === platform
    );
  }

  function getTemplate(platform,id) {
    return getTemplates(platform).find(
      template => template.id === id
    ) || null;
  }

  function mount(doc,nav) {
    const q = id => doc.getElementById(id);

    const platform = q("communicationPlatform");
    const selection = q("communicationTemplate");
    const draft = q("communicationDraft");
    const copy = q("communicationCopy");
    const reset = q("communicationReset");
    const status = q("communicationStatus");
    const guidance = q("communicationGuidance");
    const handoff = q("communicationHandoff");
    const confirmed = q("communicationHandoffConfirmed");

    if (![
      platform,selection,draft,copy,reset,status,
      guidance,handoff,confirmed
    ].every(Boolean)) return false;

    function current() {
      return getTemplate(platform.value,selection.value);
    }

    function updateCopy() {
      const template = current();

      const externalLink =
        /https?:\/\/|www\./i.test(draft.value);

      const airbnbLink =
        platform.value === "Airbnb" && externalLink;

      const requiresReview =
        platform.value !== "Airbnb" &&
        Boolean(template?.externalHandoff || externalLink);

      handoff.hidden = !requiresReview;

      copy.disabled =
        !draft.value.trim() ||
        airbnbLink ||
        (requiresReview && !confirmed.checked);

      if (airbnbLink) {
        status.textContent =
          "Remove external links from the Airbnb response.";
      }
    }

    function loadTemplate() {
      const template = current();

      draft.value = template?.message || "";
      confirmed.checked = false;
      status.textContent = "";

      updateCopy();
    }

    function loadPlatform() {
      const available = getTemplates(platform.value);

      selection.replaceChildren();

      for (const template of available) {
        const option = doc.createElement("option");

        option.value = template.id;
        option.textContent = template.title;

        selection.appendChild(option);
      }

      selection.value = available[0]?.id || "";

      guidance.textContent = platform.value === "Airbnb"
        ? "Keep booking-related conversations and arrangements on Airbnb."
        : "Review property availability and platform messaging requirements before sending.";

      loadTemplate();
    }

    platform.addEventListener("change",loadPlatform);
    selection.addEventListener("change",loadTemplate);
    reset.addEventListener("click",loadTemplate);

    confirmed.addEventListener("change",updateCopy);

    draft.addEventListener("input",()=>{
      status.textContent = "";
      confirmed.checked = false;
      updateCopy();
    });

    copy.addEventListener("click",async ()=>{
      updateCopy();

      if (copy.disabled) return;

      const text = draft.value;

      try {
        if (!nav?.clipboard?.writeText) {
          throw Error("Clipboard unavailable");
        }

        await nav.clipboard.writeText(text);

        status.textContent =
          "Response copied. Review and paste it into the selected platform.";
      } catch (_) {
        draft.focus();
        draft.select();

        status.textContent =
          "Automatic copy unavailable. Press Ctrl+C or Command+C to copy.";
      }
    });

    loadPlatform();

    return true;
  }

  return Object.freeze({
    platforms,
    templates,
    getTemplates,
    getTemplate,
    mount
  });
});
